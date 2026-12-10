import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createBackup } from '@core/backup/create';
import { listBackups } from '@core/backup/folder';
import { inspectBackup } from '@core/backup/inspect';
import type { Db } from '@core/db/client';
import { createFolder } from '@core/folder/create';
import { FolderSession } from '@core/folder/session';
import { latestMigration } from '@core/folder/snapshot';
import type { FolderDeps } from '@core/folder/types';
import { invokeTyped } from '@core/invoke';
import { AppError } from '@shared/errors';
import {
  createBackupController,
  registerBackupIpc,
  type BackupController,
  type BackupDeps,
} from '../../src/main/backup';

const APP_SCHEMA_VERSION = latestMigration('drizzle');

const tempDirs: string[] = [];
const sessions: FolderSession[] = [];
const controllers: BackupController[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const c of controllers.splice(0)) {
    c.stop();
  }
  await Promise.all(
    sessions.splice(0).map((s) => s.close({ timeoutMs: 1000 })),
  );
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix = 'mutum-backup-main-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function makeSession(
  opts: { onboard?: boolean; name?: string } = {},
): Promise<FolderSession> {
  const root = await makeTempDir('mutum-backup-session-');
  const userData = join(root, 'userData');
  const folderDir = join(root, opts.name ?? 'folder');
  mkdirSync(userData, { recursive: true });
  mkdirSync(folderDir, { recursive: true });
  const deps: FolderDeps = {
    userData,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '11111111-1111-4111-8111-111111111111',
      machineName: 'TestMac',
    },
    appVersion: '1.0.0',
    now: () => new Date('2026-12-09T12:00:00.000Z'),
  };
  const res = await createFolder(folderDir, deps);
  if (res.kind !== 'ok') {
    throw new Error(`createFolder failed: ${res.kind}`);
  }
  const session = new FolderSession(res.folder, deps);
  sessions.push(session);

  if (opts.onboard) {
    const init = invokeTyped(session.db, 'settings.initialize', {
      language: 'en',
      region: 'US',
      currency: 'USD',
    });
    if (!init.ok) {
      throw new Error(`settings.initialize failed: ${init.error.message}`);
    }
  }
  return session;
}

function seedAccountAndTx(db: Db): void {
  const acc = invokeTyped(db, 'accounts.create', {
    name: 'Checking',
    type: 'checking',
    initialBalanceMinor: 10000,
  });
  if (!acc.ok) throw new Error(acc.error.message);
  const cats = invokeTyped(db, 'categories.list', {});
  if (!cats.ok) throw new Error(cats.error.message);
  const expenseCat = cats.data.find((c) => c.kind === 'expense');
  if (!expenseCat) throw new Error('No expense category');
  const tx = invokeTyped(db, 'transactions.create', {
    accountId: acc.data.id,
    categoryId: expenseCat.id,
    kind: 'expense',
    amountMinor: 2500,
    date: '2026-12-09',
    description: 'Coffee',
    paid: true,
  });
  if (!tx.ok) throw new Error(tx.error.message);
}

interface Harness {
  root: string;
  defaultBackupDir: string;
  configFile: string;
  inspectRoot: string;
  controller: BackupController;
  setSession(s: FolderSession | null): void;
  restoreSpy: ReturnType<typeof vi.fn>;
  swapSpy: ReturnType<typeof vi.fn>;
  notifySpy: ReturnType<typeof vi.fn>;
  dialogs: {
    saveZip: ReturnType<typeof vi.fn>;
    openZip: ReturnType<typeof vi.fn>;
    pickFolder: ReturnType<typeof vi.fn>;
  };
  setNow(d: Date): void;
}

async function makeHarness(
  initialSession: FolderSession | null = null,
  opts: { liveAgents?: () => number[] } = {},
): Promise<Harness> {
  const root = await makeTempDir();
  const defaultBackupDir = join(root, 'backups');
  const configFile = join(root, 'backup-config.json');
  const inspectRoot = join(root, 'restore-inspect');
  let currentSession = initialSession;
  let currentNow = new Date('2026-12-09T14:30:00.000Z');

  const swapSpy = vi.fn<(dbPath: string) => Promise<void>>(async () => {});
  const restoreSpy = vi.fn<
    (
      validatedDbPath: string,
      beforeSwap: (session: FolderSession) => void | Promise<void>,
    ) => Promise<void>
  >(async (validatedDbPath, beforeSwap) => {
    if (!currentSession) {
      throw new AppError('NO_FOLDER', 'errors.noFolder');
    }
    await beforeSwap(currentSession);
    await swapSpy(validatedDbPath);
  });
  const notifySpy = vi.fn<() => void>();
  const dialogs = {
    saveZip: vi.fn<(defaultName: string) => Promise<string | null>>(
      async () => null,
    ),
    openZip: vi.fn<() => Promise<string | null>>(async () => null),
    pickFolder: vi.fn<() => Promise<string | null>>(async () => null),
  };

  const deps: BackupDeps = {
    folders: {
      get session() {
        return currentSession;
      },
      restore: restoreSpy,
    },
    appVersion: '1.2.3',
    appSchemaVersion: APP_SCHEMA_VERSION,
    now: () => currentNow,
    paths: { defaultBackupDir, configFile, inspectRoot },
    dialogs,
    notify: notifySpy,
    liveAgents: opts.liveAgents ?? (() => []),
  };

  const controller = createBackupController(deps);
  controllers.push(controller);

  return {
    root,
    defaultBackupDir,
    configFile,
    inspectRoot,
    controller,
    setSession(s) {
      currentSession = s;
    },
    restoreSpy,
    swapSpy,
    notifySpy,
    dialogs,
    setNow(d) {
      currentNow = d;
    },
  };
}

describe('BackupController', () => {
  describe('saveAs', () => {
    test('writes a manual backup zip to the dialog path', async () => {
      const session = await makeSession({ onboard: true });
      seedAccountAndTx(session.db);
      const h = await makeHarness(session);
      const outPath = join(h.root, 'exported.zip');
      h.dialogs.saveZip.mockResolvedValueOnce(outPath);

      const res = await h.controller.saveAs();
      expect(res.ok).toBe(true);
      if (!res.ok || !res.data) throw new Error('expected backup result');
      expect(res.data.path).toBe(outPath);
      expect(existsSync(outPath)).toBe(true);

      const verifyDir = join(h.root, 'verify');
      const inspected = inspectBackup(outPath, {
        workDir: verifyDir,
        appSchemaVersion: APP_SCHEMA_VERSION,
      });
      expect(inspected.manifest.kind).toBe('manual');
      expect(inspected.manifest.folderId).toBe(session.folder.folderId);
      expect(inspected.counts).toEqual({ accounts: 1, transactions: 1 });
    });

    test('returns ok: true, data: null when dialog is cancelled', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      h.dialogs.saveZip.mockResolvedValueOnce(null);

      const res = await h.controller.saveAs();
      expect(res).toEqual({ ok: true, data: null });
    });

    test('returns NO_FOLDER when no session is open', async () => {
      const h = await makeHarness(null);
      const res = await h.controller.saveAs();
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('expected failure');
      expect(res.error.code).toBe('NO_FOLDER');
      expect(res.error.key).toBe('errors.noFolder');
      expect(h.dialogs.saveZip).not.toHaveBeenCalled();
    });
  });

  describe('inspect', () => {
    test('returns token, counts, and sameFolder: true for a backup of the open folder', async () => {
      const session = await makeSession({ onboard: true });
      seedAccountAndTx(session.db);
      const h = await makeHarness(session);
      const zipPath = join(h.root, 'my-backup.zip');
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-09T10:00:00.000Z'),
      });

      const res = await h.controller.inspect({ path: zipPath });
      expect(res.ok).toBe(true);
      if (!res.ok || !res.data) throw new Error('expected inspection');
      expect(res.data.token).toBeTruthy();
      expect(res.data.fileName).toBe('my-backup.zip');
      expect(res.data.sameFolder).toBe(true);
      expect(res.data.counts).toEqual({ accounts: 1, transactions: 1 });
      expect(res.data.manifest.folderId).toBe(session.folder.folderId);
    });

    test('returns sameFolder: false for a backup from a different folderId', async () => {
      const session = await makeSession({ onboard: true });
      const otherSession = await makeSession({ onboard: true, name: 'other' });
      const h = await makeHarness(session);
      const zipPath = join(h.root, 'other.zip');
      createBackup(otherSession.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: {
          id: otherSession.folder.folderId,
          name: otherSession.folder.name,
        },
        now: new Date('2026-12-09T10:00:00.000Z'),
      });

      const res = await h.controller.inspect({ path: zipPath });
      expect(res.ok).toBe(true);
      if (!res.ok || !res.data) throw new Error('expected inspection');
      expect(res.data.sameFolder).toBe(false);
    });

    test('supports { pick: true } and returns null when cancelled', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      h.dialogs.openZip.mockResolvedValueOnce(null);

      const res = await h.controller.inspect({ pick: true });
      expect(res).toEqual({ ok: true, data: null });
    });

    test('returns errors.backupInvalid on a bad zip and leaves no folder in inspectRoot', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const badZip = join(h.root, 'bad.zip');
      writeFileSync(badZip, 'not a zip file');

      const res = await h.controller.inspect({ path: badZip });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('expected failure');
      expect(res.error.key).toBe('errors.backupInvalid');
      const entries = existsSync(h.inspectRoot)
        ? readdirSync(h.inspectRoot)
        : [];
      expect(entries).toEqual([]);
    });
  });

  describe('restore', () => {
    test('creates a pre-restore safety backup before swap, passes extracted db, and cleans up', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const zipPath = join(h.root, 'good.zip');
      const createdAt = '2026-12-08T10:00:00.000Z';
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date(createdAt),
      });

      const inspected = await h.controller.inspect({ path: zipPath });
      if (!inspected.ok || !inspected.data) {
        throw new Error('inspect failed');
      }
      const token = inspected.data.token;
      const workDir = join(h.inspectRoot, token);
      expect(existsSync(workDir)).toBe(true);

      let safetyCountAtSwap = 0;
      let dbPathAtSwap = '';
      let dbExistsAtSwap = false;
      h.swapSpy.mockImplementationOnce(async (dbPath: string) => {
        dbPathAtSwap = dbPath;
        dbExistsAtSwap = existsSync(dbPath);
        const backups = listBackups(
          h.defaultBackupDir,
          session.folder.folderId,
        );
        safetyCountAtSwap = backups.filter(
          (b) => b.kind === 'pre-restore',
        ).length;
      });

      const res = await h.controller.restore(token);
      expect(res).toEqual({ ok: true, data: { createdAt } });
      expect(safetyCountAtSwap).toBe(1);
      expect(dbPathAtSwap).toBe(join(workDir, 'mutumcash.db'));
      expect(dbExistsAtSwap).toBe(true);
      expect(existsSync(workDir)).toBe(false);
      expect(h.notifySpy).toHaveBeenCalled();
    });

    test('maps safety backup failure to errors.backupSafetyFailed and never runs swap', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const customDir = join(h.root, 'custom-backups');
      mkdirSync(customDir, { recursive: true });
      expect(
        h.controller.setConfig({ backupDir: customDir, autoBackup: false }).ok,
      ).toBe(true);

      const zipPath = join(h.root, 'good.zip');
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-08T10:00:00.000Z'),
      });

      const inspected = await h.controller.inspect({ path: zipPath });
      if (!inspected.ok || !inspected.data) throw new Error('inspect failed');

      // Remove the configured backup root before restore.
      rmSync(customDir, { recursive: true, force: true });

      const res = await h.controller.restore(inspected.data.token);
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('expected failure');
      expect(res.error.key).toBe('errors.backupSafetyFailed');
      expect(h.swapSpy).not.toHaveBeenCalled();
    });

    test('passes through AppError from folders.restore', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const zipPath = join(h.root, 'good.zip');
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-08T10:00:00.000Z'),
      });

      const inspected = await h.controller.inspect({ path: zipPath });
      if (!inspected.ok || !inspected.data) throw new Error('inspect failed');

      h.swapSpy.mockRejectedValueOnce(
        new AppError('CONFLICT', 'errors.restoreDuringConflict'),
      );

      const res = await h.controller.restore(inspected.data.token);
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('expected failure');
      expect(res.error.code).toBe('CONFLICT');
      expect(res.error.key).toBe('errors.restoreDuringConflict');
    });

    test('invalidates previous token on new inspect and cleans up its work dir', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const zipA = join(h.root, 'a.zip');
      const zipB = join(h.root, 'b.zip');
      createBackup(session.db, {
        outPath: zipA,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-07T10:00:00.000Z'),
      });
      createBackup(session.db, {
        outPath: zipB,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-08T10:00:00.000Z'),
      });

      const resA = await h.controller.inspect({ path: zipA });
      if (!resA.ok || !resA.data) throw new Error('inspect A failed');
      const dirA = join(h.inspectRoot, resA.data.token);
      expect(existsSync(dirA)).toBe(true);

      const resB = await h.controller.inspect({ path: zipB });
      if (!resB.ok || !resB.data) throw new Error('inspect B failed');
      expect(existsSync(dirA)).toBe(false);

      const restoreA = await h.controller.restore(resA.data.token);
      expect(restoreA.ok).toBe(false);
      if (restoreA.ok) throw new Error('expected expired');
      expect(restoreA.error.key).toBe('errors.inspectionExpired');

      const restoreB = await h.controller.restore(resB.data.token);
      expect(restoreB.ok).toBe(true);
    });

    test('expires held inspection on onSessionChange(null)', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const zipPath = join(h.root, 'good.zip');
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-08T10:00:00.000Z'),
      });

      const inspected = await h.controller.inspect({ path: zipPath });
      if (!inspected.ok || !inspected.data) throw new Error('inspect failed');
      const workDir = join(h.inspectRoot, inspected.data.token);
      expect(existsSync(workDir)).toBe(true);

      h.controller.onSessionChange(null);
      expect(existsSync(workDir)).toBe(false);

      const res = await h.controller.restore(inspected.data.token);
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('expected expired');
      expect(res.error.key).toBe('errors.inspectionExpired');
    });

    test('protects extractedDbPath from stop() and inspect() while restore is in flight and cleans up on settle', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);
      const zipPath = join(h.root, 'in-flight.zip');
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date('2026-12-08T10:00:00.000Z'),
      });

      const inspected = await h.controller.inspect({ path: zipPath });
      if (!inspected.ok || !inspected.data) throw new Error('inspect failed');
      const token = inspected.data.token;
      const workDir = join(h.inspectRoot, token);

      let releaseSwap!: () => void;
      let swapStarted!: () => void;
      const swapStartedPromise = new Promise<void>((resolve) => {
        swapStarted = resolve;
      });
      let dbExistsBeforeFinish = false;

      h.swapSpy.mockImplementationOnce(async (dbPath: string) => {
        swapStarted();
        await new Promise<void>((resolve) => {
          releaseSwap = resolve;
        });
        dbExistsBeforeFinish = existsSync(dbPath);
      });

      const restorePromise = h.controller.restore(token);
      await swapStartedPromise;

      // Calling stop() and inspect() while restore is in flight must not delete its workDir
      h.controller.stop();
      const secondInspect = await h.controller.inspect({ path: zipPath });
      expect(secondInspect.ok).toBe(true);
      expect(existsSync(join(workDir, 'mutumcash.db'))).toBe(true);

      releaseSwap();
      const res = await restorePromise;
      expect(res.ok).toBe(true);
      expect(dbExistsBeforeFinish).toBe(true);
      expect(existsSync(workDir)).toBe(false);
    });

    test('refuses restore with CONFLICT when an AI agent is connected and succeeds once disconnected', async () => {
      const session = await makeSession({ onboard: true });
      let agents = [999];
      const h = await makeHarness(session, { liveAgents: () => agents });
      const zipPath = join(h.root, 'agent-blocked.zip');
      const createdAt = '2026-12-08T10:00:00.000Z';
      createBackup(session.db, {
        outPath: zipPath,
        kind: 'manual',
        appVersion: '1.2.3',
        folder: { id: session.folder.folderId, name: session.folder.name },
        now: new Date(createdAt),
      });

      const inspected = await h.controller.inspect({ path: zipPath });
      if (!inspected.ok || !inspected.data) throw new Error('inspect failed');
      const token = inspected.data.token;

      const blocked = await h.controller.restore(token);
      expect(blocked.ok).toBe(false);
      if (blocked.ok) throw new Error('expected conflict');
      expect(blocked.error.code).toBe('CONFLICT');
      expect(blocked.error.key).toBe('errors.restoreBlockedByAgent');
      expect(h.restoreSpy).not.toHaveBeenCalled();
      expect(h.swapSpy).not.toHaveBeenCalled();
      expect(
        existsSync(h.defaultBackupDir)
          ? listBackups(h.defaultBackupDir, session.folder.folderId).filter(
              (b) => b.kind === 'pre-restore',
            )
          : [],
      ).toEqual([]);

      // Closing the AI client allows retrying with the same held inspection token.
      agents = [];
      const retried = await h.controller.restore(token);
      expect(retried).toEqual({ ok: true, data: { createdAt } });
      expect(h.restoreSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('config, auto-backup, and context', () => {
    test('rejects invalid backupDir without modifying config', async () => {
      const h = await makeHarness(null);
      expect(h.controller.getConfig()).toEqual({
        ok: true,
        data: { backupDir: null, autoBackup: true },
      });

      const res = h.controller.setConfig({
        backupDir: join(h.root, 'does-not-exist'),
        autoBackup: true,
      });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error('expected failure');
      expect(res.error.key).toBe('errors.backupDirInvalid');

      expect(h.controller.getConfig()).toEqual({
        ok: true,
        data: { backupDir: null, autoBackup: true },
      });
    });

    test('setConfig({ backupDir: null, autoBackup: false }) stops the auto timer', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);

      h.controller.start();
      const firstStatus = h.controller.status();
      expect(firstStatus.ok).toBe(true);
      if (!firstStatus.ok) throw new Error('status failed');
      expect(firstStatus.data.lastAuto?.ok).toBe(true);
      expect(
        listBackups(h.defaultBackupDir, session.folder.folderId).length,
      ).toBe(1);

      const disabled = h.controller.setConfig({
        backupDir: null,
        autoBackup: false,
      });
      expect(disabled).toEqual({
        ok: true,
        data: { backupDir: null, autoBackup: false },
      });

      h.setNow(new Date('2026-12-11T14:30:00.000Z'));
      vi.advanceTimersByTime(2 * 60 * 60 * 1000);

      expect(
        listBackups(h.defaultBackupDir, session.folder.folderId).length,
      ).toBe(1);
    });

    test('switching backupDir clears stale auto-backup error and runs a fresh check, and disabling autoBackup clears lastAuto', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);

      const vanishingDir = join(h.root, 'vanishing');
      mkdirSync(vanishingDir, { recursive: true });
      expect(
        h.controller.setConfig({ backupDir: vanishingDir, autoBackup: true })
          .ok,
      ).toBe(true);

      // Delete the configured directory so the initial auto-backup fails
      rmSync(vanishingDir, { recursive: true, force: true });
      h.controller.start();

      const failedStatus = h.controller.status();
      expect(failedStatus.ok).toBe(true);
      if (!failedStatus.ok) throw new Error('status failed');
      expect(failedStatus.data.lastAuto?.ok).toBe(false);

      // Switching to a valid directory clears the stale failure and runs a fresh check
      const validDir = join(h.root, 'valid-backups');
      mkdirSync(validDir, { recursive: true });
      expect(
        h.controller.setConfig({ backupDir: validDir, autoBackup: true }).ok,
      ).toBe(true);

      const recoveredStatus = h.controller.status();
      expect(recoveredStatus.ok).toBe(true);
      if (!recoveredStatus.ok) throw new Error('status failed');
      expect(recoveredStatus.data.lastAuto?.ok).toBe(true);
      expect(listBackups(validDir, session.folder.folderId).length).toBe(1);

      // Disabling autoBackup clears lastAuto
      expect(
        h.controller.setConfig({ backupDir: validDir, autoBackup: false }).ok,
      ).toBe(true);
      expect(h.controller.status()).toEqual({
        ok: true,
        data: { lastAuto: null },
      });
    });

    test('onSessionChange resets lastAuto before running checkNow on the new session', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(null);
      h.controller.start();

      expect(h.controller.status()).toEqual({
        ok: true,
        data: { lastAuto: null },
      });

      h.setSession(session);
      h.controller.onSessionChange(session);

      const status = h.controller.status();
      expect(status.ok).toBe(true);
      if (!status.ok) throw new Error('status failed');
      expect(status.data.lastAuto?.ok).toBe(true);

      h.setSession(null);
      h.controller.onSessionChange(null);
      expect(h.controller.status()).toEqual({
        ok: true,
        data: { lastAuto: null },
      });
    });

    test('pickFolder updates config or returns null when cancelled', async () => {
      const h = await makeHarness(null);
      h.dialogs.pickFolder.mockResolvedValueOnce(null);
      expect(await h.controller.pickFolder()).toEqual({ ok: true, data: null });

      const customDir = join(h.root, 'picked');
      mkdirSync(customDir, { recursive: true });
      h.dialogs.pickFolder.mockResolvedValueOnce(customDir);

      expect(await h.controller.pickFolder()).toEqual({
        ok: true,
        data: { backupDir: customDir, autoBackup: true },
      });
      expect(h.controller.getConfig()).toEqual({
        ok: true,
        data: { backupDir: customDir, autoBackup: true },
      });
    });

    test('context follows config and creates defaultBackupDir on demand', async () => {
      const session = await makeSession({ onboard: true });
      const h = await makeHarness(session);

      expect(existsSync(h.defaultBackupDir)).toBe(false);
      const defaultCtx = h.controller.context(session);
      expect(existsSync(h.defaultBackupDir)).toBe(true);
      expect(defaultCtx.backupDir).toBe(h.defaultBackupDir);
      expect(defaultCtx.isDefaultBackupDir).toBe(true);
      expect(defaultCtx.folder.id).toBe(session.folder.folderId);
      expect(defaultCtx.folder.name).toBe(session.folder.name);

      const customDir = join(h.root, 'custom');
      mkdirSync(customDir, { recursive: true });
      h.controller.setConfig({ backupDir: customDir, autoBackup: true });

      const customCtx = h.controller.context(session);
      expect(customCtx.backupDir).toBe(customDir);
      expect(customCtx.isDefaultBackupDir).toBe(false);
    });
  });

  describe('registerBackupIpc', () => {
    test('registers all backup channels and validates arguments safely', async () => {
      const h = await makeHarness(null);
      const handlers = new Map<string, (...args: unknown[]) => unknown>();
      registerBackupIpc(
        { handle: (ch, fn) => void handlers.set(ch, fn as never) },
        h.controller,
      );

      expect([...handlers.keys()].toSorted()).toEqual([
        'backup:getConfig',
        'backup:inspect',
        'backup:pickFolder',
        'backup:restore',
        'backup:saveAs',
        'backup:setConfig',
        'backup:status',
      ]);

      expect(await handlers.get('backup:getConfig')!({})).toEqual({
        ok: true,
        data: { backupDir: null, autoBackup: true },
      });
      expect(await handlers.get('backup:status')!({})).toEqual({
        ok: true,
        data: { lastAuto: null },
      });

      const badCfg = await handlers.get('backup:setConfig')!({}, 'invalid');
      expect(badCfg).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION', key: 'validation.invalidInput' },
      });

      const badInspect = await handlers.get('backup:inspect')!({}, 123);
      expect(badInspect).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION', key: 'validation.invalidInput' },
      });

      const badInspectPickFalse = await handlers.get('backup:inspect')!(
        {},
        { pick: false, path: '/a.zip' },
      );
      expect(badInspectPickFalse).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION', key: 'validation.invalidInput' },
      });

      const badInspectBoth = await handlers.get('backup:inspect')!(
        {},
        { pick: true, path: '/a.zip' },
      );
      expect(badInspectBoth).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION', key: 'validation.invalidInput' },
      });

      const badRestore = await handlers.get('backup:restore')!({}, '');
      expect(badRestore).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION', key: 'validation.invalidInput' },
      });
    });
  });
});
