import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { IpcMain } from 'electron';
import { startAutoBackup, type AutoBackupResult } from '@core/backup/auto';
import {
  readBackupConfig,
  writeBackupConfig,
  type BackupConfig,
} from '@core/backup/config';
import { createBackup, type BackupFolderRef } from '@core/backup/create';
import { ensureFolderBackupDir } from '@core/backup/folder';
import { inspectBackup, type BackupInspection } from '@core/backup/inspect';
import { backupFileName, uniqueBackupPath } from '@core/backup/names';
import type { HandlerContext } from '@core/context';
import type { FolderSession } from '@core/folder/session';
import { AppError, type Result } from '@shared/errors';
import type {
  BackupInspectionSummary,
  BackupResult,
} from '@shared/schemas/backup';
import type { FolderController } from './folder-controller';

export const BACKUP_CHANGED_CHANNEL = 'backup:changed';

export interface BackupDeps {
  folders: Pick<FolderController, 'session' | 'restore'>;
  appVersion: string;
  appSchemaVersion: number;
  now: () => Date;
  paths: { defaultBackupDir: string; configFile: string; inspectRoot: string };
  dialogs: {
    saveZip(defaultName: string): Promise<string | null>;
    openZip(): Promise<string | null>;
    pickFolder(): Promise<string | null>;
  };
  notify(): void;
  liveAgents: () => number[];
}

export interface BackupController {
  status(): Result<{ lastAuto: AutoBackupResult | null }>;
  getConfig(): Result<BackupConfig>;
  setConfig(cfg: BackupConfig): Result<BackupConfig>;
  pickFolder(): Promise<Result<BackupConfig | null>>;
  saveAs(): Promise<Result<BackupResult | null>>;
  inspect(
    arg: { path: string } | { pick: true },
  ): Promise<Result<BackupInspectionSummary | null>>;
  restore(token: string): Promise<Result<{ createdAt: string }>>;
  context(session: FolderSession): HandlerContext;
  onSessionChange(session: FolderSession | null): void;
  start(): void;
  stop(): void;
}

interface HeldInspection {
  token: string;
  workDir: string;
  inspection: BackupInspection;
  folderId: string;
}

function okResult<T>(data: T): Result<T> {
  return { ok: true, data };
}

function errResult(err: unknown): Result<never> {
  const appErr =
    err instanceof AppError
      ? err
      : new AppError('INTERNAL', 'errors.unexpected');
  return {
    ok: false,
    error: {
      code: appErr.code,
      key: appErr.key,
      params: appErr.params,
      message: appErr.message,
    },
  };
}

function isBackupConfig(value: unknown): value is BackupConfig {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const validDir =
    v['backupDir'] === null ||
    (typeof v['backupDir'] === 'string' && v['backupDir'].length > 0);
  return validDir && typeof v['autoBackup'] === 'boolean';
}

function isInspectArg(
  value: unknown,
): value is { path: string } | { pick: true } {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if ('pick' in v) {
    return v['pick'] === true && !('path' in v);
  }
  return typeof v['path'] === 'string' && v['path'].length > 0;
}

function removeWorkDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // best-effort temp cleanup
  }
}

function resolveBackupDirFromConfig(
  config: BackupConfig,
  defaultBackupDir: string,
): { dir: string; isDefault: boolean } {
  if (config.backupDir !== null) {
    return { dir: config.backupDir, isDefault: false };
  }
  mkdirSync(defaultBackupDir, { recursive: true });
  return { dir: defaultBackupDir, isDefault: true };
}

/**
 * Builds a `HandlerContext` directly from the persisted backup config file
 * without requiring a running `BackupController` (used by headless modes).
 */
export function handlerContextFromConfig(p: {
  configFile: string;
  defaultBackupDir: string;
  folder: BackupFolderRef;
  appVersion: string;
  now?: () => Date;
}): HandlerContext {
  const config = readBackupConfig(p.configFile);
  const { dir, isDefault } = resolveBackupDirFromConfig(
    config,
    p.defaultBackupDir,
  );
  return {
    backupDir: dir,
    isDefaultBackupDir: isDefault,
    folder: p.folder,
    appVersion: p.appVersion,
    now: p.now ?? (() => new Date()),
  };
}

/**
 * Coordinates backup configuration, automatic daily backups, manual Save As
 * exports, restore inspection tokens, and in-session restore orchestration.
 */
export function createBackupController(deps: BackupDeps): BackupController {
  let config: BackupConfig = readBackupConfig(deps.paths.configFile);
  let lastAuto: AutoBackupResult | null = null;
  let scheduler: { stop(): void; checkNow(): void } | null = null;
  let started = false;
  let held: HeldInspection | null = null;

  function resolveBackupDir(): { dir: string; isDefault: boolean } {
    return resolveBackupDirFromConfig(config, deps.paths.defaultBackupDir);
  }

  function dropHeld(): void {
    if (!held) return;
    const dir = held.workDir;
    held = null;
    removeWorkDir(dir);
  }

  function startScheduler(): void {
    if (scheduler || !config.autoBackup) return;
    scheduler = startAutoBackup({
      getTarget: () => {
        const session = deps.folders.session;
        if (!session) return null;
        const { dir } = resolveBackupDir();
        return {
          db: session.db,
          backupDir: dir,
          folder: {
            id: session.folder.folderId,
            name: session.folder.name,
          },
        };
      },
      appVersion: deps.appVersion,
      now: deps.now,
      onResult: (result) => {
        lastAuto = result;
        deps.notify();
      },
    });
  }

  function stopScheduler(): void {
    if (!scheduler) return;
    scheduler.stop();
    scheduler = null;
  }

  const controller: BackupController = {
    status(): Result<{ lastAuto: AutoBackupResult | null }> {
      return okResult({ lastAuto });
    },

    getConfig(): Result<BackupConfig> {
      return okResult({ ...config });
    },

    setConfig(cfg: BackupConfig): Result<BackupConfig> {
      try {
        const next: BackupConfig = {
          backupDir: cfg.backupDir,
          autoBackup: cfg.autoBackup,
        };
        const dirChanged = next.backupDir !== config.backupDir;
        writeBackupConfig(deps.paths.configFile, next);
        config = next;
        if (dirChanged || !config.autoBackup) {
          lastAuto = null;
        }
        if (config.autoBackup) {
          if (started) {
            const wasRunning = scheduler !== null;
            startScheduler();
            if (dirChanged && wasRunning) {
              scheduler?.checkNow();
            }
          }
        } else {
          stopScheduler();
        }
        deps.notify();
        return okResult({ ...config });
      } catch (err) {
        return errResult(err);
      }
    },

    async pickFolder(): Promise<Result<BackupConfig | null>> {
      try {
        const chosen = await deps.dialogs.pickFolder();
        if (chosen === null) {
          return okResult(null);
        }
        return controller.setConfig({
          backupDir: chosen,
          autoBackup: config.autoBackup,
        });
      } catch (err) {
        return errResult(err);
      }
    },

    async saveAs(): Promise<Result<BackupResult | null>> {
      try {
        const session = deps.folders.session;
        if (!session) {
          throw new AppError('NO_FOLDER', 'errors.noFolder');
        }
        const defaultName = backupFileName('manual', deps.now());
        const outPath = await deps.dialogs.saveZip(defaultName);
        if (outPath === null) {
          return okResult(null);
        }
        const current = deps.folders.session;
        if (!current) {
          throw new AppError('NO_FOLDER', 'errors.noFolder');
        }
        const result = createBackup(current.db, {
          outPath,
          kind: 'manual',
          appVersion: deps.appVersion,
          folder: {
            id: current.folder.folderId,
            name: current.folder.name,
          },
          now: deps.now(),
        });
        return okResult(result);
      } catch (err) {
        return errResult(err);
      }
    },

    async inspect(
      arg: { path: string } | { pick: true },
    ): Promise<Result<BackupInspectionSummary | null>> {
      try {
        const session = deps.folders.session;
        if (!session) {
          throw new AppError('NO_FOLDER', 'errors.noFolder');
        }

        let zipPath: string | null;
        if ('pick' in arg && arg.pick === true) {
          zipPath = await deps.dialogs.openZip();
        } else if ('path' in arg && typeof arg.path === 'string') {
          zipPath = arg.path;
        } else {
          throw new AppError('VALIDATION', 'validation.invalidInput');
        }
        if (zipPath === null) {
          return okResult(null);
        }

        const current = deps.folders.session;
        if (!current) {
          throw new AppError('NO_FOLDER', 'errors.noFolder');
        }

        dropHeld();

        const token = randomUUID();
        const workDir = join(deps.paths.inspectRoot, token);
        let inspection: BackupInspection;
        try {
          inspection = inspectBackup(zipPath, {
            workDir,
            appSchemaVersion: deps.appSchemaVersion,
          });
        } catch (err) {
          removeWorkDir(workDir);
          throw err;
        }

        held = {
          token,
          workDir,
          inspection,
          folderId: current.folder.folderId,
        };

        return okResult({
          token,
          manifest: inspection.manifest,
          counts: inspection.counts,
          fileName: basename(zipPath),
          sameFolder: inspection.manifest.folderId === current.folder.folderId,
        });
      } catch (err) {
        return errResult(err);
      }
    },

    async restore(token: string): Promise<Result<{ createdAt: string }>> {
      let workDirToClean: string | null = null;
      try {
        const session = deps.folders.session;
        if (!session) {
          throw new AppError('NO_FOLDER', 'errors.noFolder');
        }
        if (
          !held ||
          held.token !== token ||
          held.folderId !== session.folder.folderId
        ) {
          throw new AppError('CONFLICT', 'errors.inspectionExpired');
        }
        if (deps.liveAgents().length > 0) {
          throw new AppError('CONFLICT', 'errors.restoreBlockedByAgent');
        }

        const currentHeld = held;
        held = null;
        workDirToClean = currentHeld.workDir;
        const createdAt = currentHeld.inspection.manifest.createdAt;

        await deps.folders.restore(
          currentHeld.inspection.extractedDbPath,
          (activeSession) => {
            try {
              const { dir: backupRoot } = resolveBackupDir();
              const folderDir = ensureFolderBackupDir(
                backupRoot,
                activeSession.folder.folderId,
              );
              const now = deps.now();
              const outPath = uniqueBackupPath(
                folderDir,
                backupFileName('pre-restore', now),
              );
              createBackup(activeSession.db, {
                outPath,
                kind: 'pre-restore',
                appVersion: deps.appVersion,
                folder: {
                  id: activeSession.folder.folderId,
                  name: activeSession.folder.name,
                },
                now,
              });
            } catch {
              throw new AppError('INTERNAL', 'errors.backupSafetyFailed');
            }
          },
        );

        deps.notify();
        return okResult({ createdAt });
      } catch (err) {
        return errResult(err);
      } finally {
        if (workDirToClean !== null) {
          removeWorkDir(workDirToClean);
        }
      }
    },

    context(session: FolderSession): HandlerContext {
      const { dir, isDefault } = resolveBackupDir();
      return {
        backupDir: dir,
        isDefaultBackupDir: isDefault,
        folder: {
          id: session.folder.folderId,
          name: session.folder.name,
        },
        appVersion: deps.appVersion,
        now: deps.now,
      };
    },

    onSessionChange(session: FolderSession | null): void {
      dropHeld();
      const hadLastAuto = lastAuto !== null;
      lastAuto = null;
      if (session && scheduler) {
        scheduler.checkNow();
      }
      if (hadLastAuto && lastAuto === null) {
        deps.notify();
      }
    },

    start(): void {
      started = true;
      startScheduler();
    },

    stop(): void {
      started = false;
      stopScheduler();
      dropHeld();
    },
  };

  return controller;
}

/** Registers `backup:*` IPC handlers delegating to the `BackupController`. */
export function registerBackupIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  c: BackupController,
): void {
  ipcMain.handle('backup:status', () => c.status());
  ipcMain.handle('backup:getConfig', () => c.getConfig());
  ipcMain.handle('backup:setConfig', (_event, cfg: unknown) => {
    if (!isBackupConfig(cfg)) {
      return errResult(new AppError('VALIDATION', 'validation.invalidInput'));
    }
    return c.setConfig(cfg);
  });
  ipcMain.handle('backup:pickFolder', () => c.pickFolder());
  ipcMain.handle('backup:saveAs', () => c.saveAs());
  ipcMain.handle('backup:inspect', (_event, arg: unknown) => {
    if (!isInspectArg(arg)) {
      return errResult(new AppError('VALIDATION', 'validation.invalidInput'));
    }
    return c.inspect(arg);
  });
  ipcMain.handle('backup:restore', (_event, token: unknown) => {
    if (typeof token !== 'string' || token.length === 0) {
      return errResult(new AppError('VALIDATION', 'validation.invalidInput'));
    }
    return c.restore(token);
  });
}
