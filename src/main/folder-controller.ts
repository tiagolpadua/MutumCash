import { realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { IpcMain } from 'electron';
import { MANIFEST_FILE, QUIT_TIMEOUT_MS } from '@core/folder/constants';
import { createFolder } from '@core/folder/create';
import { exists } from '@core/folder/fsutil';
import { hasLegacyDb, importLegacy } from '@core/folder/import-legacy';
import { removeLock } from '@core/folder/manifest';
import { openFolder, type Ask, type OpenResult } from '@core/folder/open';
import {
  clearRecents,
  readRecents,
  removeRecent,
  touchRecent,
} from '@core/folder/recent';
import { FolderSession } from '@core/folder/session';
import type { FolderDeps, OpenFolder } from '@core/folder/types';
import { AppError } from '@shared/errors';
import type { FolderState, RecentEntry, SyncStatus } from '@shared/folder';

export const FOLDER_CHANGED_CHANNEL = 'folder:changed';

export type ControllerDeps = FolderDeps & {
  ask: Ask;
  askCloseUnpublished: () => Promise<'close' | 'cancel'>;
  pickFolder: (purpose: 'create' | 'open') => Promise<string | null>;
  showError: (key: string) => void;
  onState: (s: FolderState) => void;
  onDataChanged: () => void;
  onSessionChange?: (session: FolderSession | null) => void;
  reveal: (path: string) => void;
};

async function canonicalPath(p: string): Promise<string> {
  try {
    return await realpath(p);
  } catch {
    return resolve(p);
  }
}

async function isSamePath(a: string, b: string): Promise<boolean> {
  return (await canonicalPath(a)) === (await canonicalPath(b));
}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`invalid ${label}`);
  }
  return value;
}

/** Coordinates folder lifecycle, active `FolderSession`, recents, and state notifications. */
export class FolderController {
  private readonly deps: ControllerDeps;
  private currentSession: FolderSession | null = null;
  private lifecycleQueue: Promise<unknown> = Promise.resolve();
  private quitting = false;

  constructor(deps: ControllerDeps) {
    this.deps = deps;
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lifecycleQueue.then(fn, fn);
    this.lifecycleQueue = next.catch(() => {});
    return next;
  }

  get session(): FolderSession | null {
    return this.currentSession;
  }

  /** List recent folders annotated with whether their manifest currently exists on disk. */
  async recents(): Promise<(RecentEntry & { available: boolean })[]> {
    const entries = await readRecents(this.deps.userData);
    return Promise.all(
      entries.map(async (entry) => ({
        path: entry.path,
        name: entry.name,
        folderId: entry.folderId,
        lastOpenedAt: entry.lastOpenedAt,
        available: await exists(join(entry.path, MANIFEST_FILE)),
      })),
    );
  }

  /** Return the current folder state (`none` with recents/legacy info, or `open`). */
  async state(): Promise<FolderState> {
    if (this.currentSession !== null) {
      return this.openState(this.currentSession);
    }
    const [recents, hasLegacy] = await Promise.all([
      this.recents(),
      hasLegacyDb(this.deps.userData),
    ]);
    return { kind: 'none', recents, hasLegacy };
  }

  /** Reopen the most recent folder if available, otherwise remain in `none` state. */
  async startup(): Promise<void> {
    await this.runExclusive(() => this.startupInternal());
  }

  /** Prompt for an empty directory and initialize a new data folder there. */
  async create(): Promise<void> {
    await this.createOrMigrate((path) => createFolder(path, this.deps));
  }

  /** Prompt for an existing data folder and open it. */
  async open(): Promise<void> {
    const path = await this.deps.pickFolder('open');
    if (path === null || this.quitting) {
      return;
    }
    await this.runExclusive(() => this.openPathInternal(path));
  }

  /** Open a specific recent folder path without showing the directory picker. */
  async openRecent(path: string): Promise<void> {
    await this.runExclusive(() => this.openPathInternal(path));
  }

  /** Prompt for an empty directory and migrate the legacy `mutumcash.db` into it. */
  async migrateLegacy(): Promise<void> {
    await this.createOrMigrate((path) => importLegacy(path, this.deps));
  }

  /** Remove a single path from the recent folders list and broadcast updated state. */
  async removeRecent(path: string): Promise<void> {
    await removeRecent(this.deps.userData, path);
    await this.emitState();
  }

  /** Clear all recent folder entries and broadcast updated state. */
  async clearRecents(): Promise<void> {
    await clearRecents(this.deps.userData);
    await this.emitState();
  }

  /**
   * Close the active folder session. If unpublished changes exist in `error` or
   * `conflict` state, prompts first and returns `false` if the user cancels.
   */
  async close(): Promise<boolean> {
    return this.runExclusive(() => this.closeInternal());
  }

  /**
   * Publish the active session now ("Save to folder now"), including writes
   * made while an earlier publish was still in flight.
   */
  async publishNow(): Promise<void> {
    if (!this.currentSession) {
      return;
    }
    await this.currentSession.publishLatest();
  }

  /**
   * Resolve an active runtime conflict using the chosen version. Refusals
   * raised as `AppError` (e.g. an AI client holds the working copy) are shown
   * as a translated error instead of rejecting.
   */
  async resolveConflict(choice: 'useFolder' | 'keepMine'): Promise<void> {
    if (!this.currentSession) {
      return;
    }
    try {
      await this.currentSession.resolveConflict(choice);
    } catch (err) {
      if (err instanceof AppError) {
        this.deps.showError(err.key);
        return;
      }
      throw err;
    }
  }

  /**
   * Restore a validated backup database into the active folder session,
   * running `beforeSwap` first inside the exclusive lifecycle queue.
   */
  async restore(
    validatedDbPath: string,
    beforeSwap: (session: FolderSession) => void | Promise<void>,
  ): Promise<void> {
    return this.runExclusive(async () => {
      const session = this.currentSession;
      if (session === null) {
        throw new AppError('NO_FOLDER', 'errors.noFolder');
      }
      // Refuse before beforeSwap so a refused restore leaves no safety backup.
      if (session.status.state === 'conflict') {
        throw new AppError('CONFLICT', 'errors.restoreDuringConflict');
      }
      await beforeSwap(session);
      await session.restore(validatedDbPath);
    });
  }

  /** Reveal the currently open folder in the OS file manager. */
  reveal(): void {
    if (!this.currentSession) {
      return;
    }
    this.deps.reveal(this.currentSession.folder.path);
  }

  /** Close any active session for app shutdown using `QUIT_TIMEOUT_MS` without prompting. */
  async quit(): Promise<void> {
    this.quitting = true;
    const session = this.currentSession;
    if (!session) {
      return;
    }
    this.currentSession = null;
    this.deps.onSessionChange?.(null);
    await session.close({ timeoutMs: QUIT_TIMEOUT_MS });
  }

  private async startupInternal(): Promise<void> {
    if (this.quitting || this.currentSession !== null) {
      return;
    }
    const list = await this.recents();
    const first = list[0];
    if (!first || !first.available) {
      await this.emitState();
      return;
    }

    const res = await this.tryOpenFolder(first.path);
    if (this.quitting) {
      if (res.kind === 'ok') {
        await this.discardOpenFolder(res.folder);
      }
      return;
    }
    if (res.kind !== 'ok') {
      if (res.kind !== 'cancelled' && res.kind !== 'failed') {
        this.deps.showError(`folder.errors.${res.kind}`);
      }
      await this.emitState();
      return;
    }

    await this.activateFolder(res.folder, res.publishNow);
  }

  private async closeInternal(): Promise<boolean> {
    const session = this.currentSession;
    if (session === null) {
      return true;
    }

    const status = session.status;
    if (status.state === 'error' || status.state === 'conflict') {
      const choice = await this.deps.askCloseUnpublished();
      if (choice === 'cancel') {
        return false;
      }
    }

    await session.close();
    if (this.currentSession === session) {
      this.currentSession = null;
      this.deps.onSessionChange?.(null);
    }
    await this.emitState();
    return true;
  }

  private async createOrMigrate(
    run: (
      path: string,
    ) => Promise<{ kind: 'ok'; folder: OpenFolder } | { kind: 'notEmpty' }>,
  ): Promise<void> {
    const path = await this.deps.pickFolder('create');
    if (path === null || this.quitting) {
      return;
    }
    await this.runExclusive(async () => {
      if (this.quitting) {
        return;
      }
      if (!(await this.closeInternal())) {
        return;
      }
      const res = await run(path);
      if (this.quitting) {
        if (res.kind === 'ok') {
          await this.discardOpenFolder(res.folder);
        }
        return;
      }
      if (res.kind !== 'ok') {
        this.deps.showError(`folder.errors.${res.kind}`);
        return;
      }
      await this.activateFolder(res.folder, false);
    });
  }

  private async openPathInternal(path: string): Promise<void> {
    if (this.quitting) {
      return;
    }
    if (
      this.currentSession !== null &&
      (await isSamePath(this.currentSession.folder.path, path))
    ) {
      return;
    }
    if (!(await this.closeInternal())) {
      return;
    }
    const res = await this.tryOpenFolder(path);
    if (this.quitting) {
      if (res.kind === 'ok') {
        await this.discardOpenFolder(res.folder);
      }
      return;
    }
    if (res.kind !== 'ok') {
      if (res.kind !== 'cancelled' && res.kind !== 'failed') {
        this.deps.showError(`folder.errors.${res.kind}`);
      }
      return;
    }
    await this.activateFolder(res.folder, res.publishNow);
  }

  /**
   * Call `openFolder`, turning a thrown error into `{ kind: 'failed' }` after
   * showing it: an `AppError` by its i18n key, anything else (EACCES, I/O
   * errors) as `folder.errors.unavailable`. Keeps a broken recent folder from
   * crashing startup on every launch.
   */
  private async tryOpenFolder(
    path: string,
  ): Promise<OpenResult | { kind: 'failed' }> {
    try {
      return await openFolder(path, this.deps, this.deps.ask);
    } catch (err) {
      if (err instanceof AppError) {
        this.deps.showError(err.key);
      } else {
        console.error(`Failed to open data folder ${path}:`, err);
        this.deps.showError('folder.errors.unavailable');
      }
      return { kind: 'failed' };
    }
  }

  private async discardOpenFolder(folder: OpenFolder): Promise<void> {
    if (folder.db.$client.open) {
      folder.db.$client.close();
    }
    await removeLock(folder.path, this.deps.machine.machineId).catch(() => {});
  }

  private async activateFolder(
    folder: OpenFolder,
    publishNow: boolean,
  ): Promise<void> {
    try {
      await touchRecent(
        this.deps.userData,
        { path: folder.path, name: folder.name, folderId: folder.folderId },
        this.deps.now(),
      );
    } catch (err) {
      await this.discardOpenFolder(folder);
      throw err;
    }

    if (this.quitting) {
      await this.discardOpenFolder(folder);
      return;
    }

    const session = new FolderSession(folder, this.deps, {
      onStatus: (status) => {
        if (this.currentSession === session) {
          this.deps.onState(this.openState(session, status));
        }
      },
      onExternalChange: () => {
        this.deps.onDataChanged();
      },
    });
    this.currentSession = session;
    this.deps.onSessionChange?.(session);
    this.deps.onState(this.openState(session));
    if (publishNow) {
      void session.publishNow();
    }
  }

  private openState(
    session: FolderSession,
    status: SyncStatus = session.status,
  ): FolderState {
    return {
      kind: 'open',
      name: session.folder.name,
      path: session.folder.path,
      status,
      conflictCopies: session.folder.conflictCopies,
    };
  }

  private async emitState(): Promise<void> {
    this.deps.onState(await this.state());
  }
}

/** Registers `folder:*` IPC handlers delegating to the `FolderController`. */
export function registerFolderIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  c: FolderController,
): void {
  ipcMain.handle('folder:state', () => c.state());
  ipcMain.handle('folder:create', () => c.create());
  ipcMain.handle('folder:open', () => c.open());
  ipcMain.handle('folder:openRecent', (_event, path: unknown) =>
    c.openRecent(assertNonEmptyString(path, 'folder path')),
  );
  ipcMain.handle('folder:removeRecent', (_event, path: unknown) =>
    c.removeRecent(assertNonEmptyString(path, 'folder path')),
  );
  ipcMain.handle('folder:migrateLegacy', () => c.migrateLegacy());
  ipcMain.handle('folder:close', () => c.close());
  ipcMain.handle('folder:publishNow', () => c.publishNow());
  ipcMain.handle('folder:resolveConflict', (_event, choice: unknown) => {
    if (choice !== 'useFolder' && choice !== 'keepMine') {
      throw new Error('invalid conflict resolution choice');
    }
    return c.resolveConflict(choice);
  });
  ipcMain.handle('folder:reveal', () => c.reveal());
}
