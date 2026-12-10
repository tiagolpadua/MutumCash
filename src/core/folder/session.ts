import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { SyncStatus } from '@shared/folder';
import { openDb, type Db } from '../db/client';
import { watchExternalChanges } from '../watch';
import { assertNoLiveAgents } from './agents';
import {
  BEFORE_RESTORE_SUFFIX,
  DB_FILE,
  HEARTBEAT_MS,
  MANIFEST_FILE,
  PUBLISH_DEBOUNCE_MS,
  QUIT_TIMEOUT_MS,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
} from './constants';
import { copyFileAtomic, exists, sha256File } from './fsutil';
import { readManifest, removeLock, writeLock } from './manifest';
import { backupConflictLoser, publish } from './publish';
import { dbSchemaVersion, latestMigration, snapshotDb } from './snapshot';
import { writeState } from './state';
import type { FolderDeps, OpenFolder, PublishResult } from './types';

export type FolderSessionOpts = {
  onStatus?: (status: SyncStatus) => void;
  onExternalChange?: () => void;
  publishFn?: typeof publish;
  openDbFn?: typeof openDb;
};

/**
 * Coordinates debounced publishing, lock heartbeats, external DB change
 * watching, exponential-backoff retries, runtime conflict resolution, and
 * graceful shutdown for an open data folder.
 */
export class FolderSession {
  readonly folder: OpenFolder;
  private readonly deps: FolderDeps;
  private readonly opts: FolderSessionOpts;
  private readonly publishFn: typeof publish;
  private readonly openDbFn: typeof openDb;
  private readonly openedAt: string;

  private currentDb: Db;
  private currentStatus: SyncStatus;
  private lastSavedAt: string | null;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = RETRY_BASE_MS;

  private inFlightPublish: Promise<PublishResult> | null = null;
  private inFlightSwap: Promise<void> | null = null;
  private stopWatchFn: (() => void) | null = null;
  private closed = false;
  private disposed = false;
  private closePromise: Promise<{ published: boolean }> | null = null;

  constructor(
    folder: OpenFolder,
    deps: FolderDeps,
    opts: FolderSessionOpts = {},
  ) {
    this.folder = folder;
    this.deps = deps;
    this.opts = opts;
    this.publishFn = opts.publishFn ?? publish;
    this.openDbFn = opts.openDbFn ?? openDb;
    this.openedAt = deps.now().toISOString();

    this.currentDb = folder.db;
    this.lastSavedAt = folder.publishedAt || null;
    this.currentStatus = { state: 'saved', at: folder.publishedAt };

    this.scheduleHeartbeat();
    this.startWatching();
  }

  get db(): Db {
    return this.currentDb;
  }

  get status(): SyncStatus {
    return this.currentStatus;
  }

  /** Arm or reset the debounced publish timer after a local mutation. */
  markChanged(): void {
    if (this.closed || this.currentStatus.state === 'conflict') {
      return;
    }
    this.clearTimer('debounce');
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (!this.closed && this.currentStatus.state !== 'conflict') {
        void this.publishNow();
      }
    }, PUBLISH_DEBOUNCE_MS);
  }

  /**
   * Run a publish immediately. Concurrent calls while a publish is already in
   * flight share the same promise instead of starting a second publish.
   */
  publishNow(): Promise<PublishResult> {
    if (this.inFlightPublish) {
      return this.inFlightPublish;
    }
    const pending = this.doPublish().finally(() => {
      if (this.inFlightPublish === pending) {
        this.inFlightPublish = null;
      }
    });
    this.inFlightPublish = pending;
    return pending;
  }

  /**
   * Publish a snapshot that includes every write made before this call. Unlike
   * `publishNow`, it does not reuse an in-flight publish (whose snapshot may
   * predate the latest writes): it waits for it and then publishes again. A
   * second publish with no new writes is cheap and reports `unchanged`. Used
   * for close and for the explicit "Save to folder now" action.
   */
  async publishLatest(): Promise<PublishResult> {
    const inFlight = this.inFlightPublish;
    if (inFlight) {
      await inFlight;
    }
    return this.publishNow();
  }

  /** Resolve a runtime publish conflict by keeping local data or reloading the folder DB. */
  resolveConflict(choice: 'useFolder' | 'keepMine'): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }
    return this.enqueueSwap(() => this.doResolveConflict(choice));
  }

  /**
   * Replace the open working database with a validated backup DB file,
   * migrating it outside `work.db` before swapping and publishing the result.
   */
  restore(validatedDbPath: string): Promise<void> {
    // The agent-lock check (an AI client has work.db open) lives in main's BackupController.restore.
    if (this.closed) {
      return Promise.resolve();
    }
    return this.enqueueSwap(() => this.doRestore(validatedDbPath));
  }

  private enqueueSwap(fn: () => Promise<void>): Promise<void> {
    const prev = this.inFlightSwap ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next
      .catch(() => {})
      .finally(() => {
        if (this.inFlightSwap === tracked) {
          this.inFlightSwap = null;
        }
      });
    this.inFlightSwap = tracked;
    return next;
  }

  private assertNotConflicted(): void {
    if (this.currentStatus.state === 'conflict') {
      throw new AppError('CONFLICT', 'errors.restoreDuringConflict');
    }
  }

  private async doRestore(validatedDbPath: string): Promise<void> {
    this.assertNotConflicted();

    this.clearTimer('debounce');
    this.clearTimer('retry');
    if (this.inFlightPublish) {
      await this.inFlightPublish;
    }
    this.assertNotConflicted();

    const incomingPath = join(this.folder.cacheDir, 'incoming.db');
    await this.removeDbAndSidecars(incomingPath);
    try {
      await copyFileAtomic(validatedDbPath, incomingPath);
      const stagedDb = this.openDbFn(incomingPath, this.deps.migrationsFolder);
      if (stagedDb.$client.open) {
        stagedDb.$client.close();
      }
    } catch {
      await this.removeDbAndSidecars(incomingPath).catch(() => {});
      throw new AppError('INTERNAL', 'errors.restoreFailed');
    }

    const workDbPath = join(this.folder.cacheDir, 'work.db');
    await this.removeBeforeRestoreFiles(workDbPath);

    this.stopWatch();
    if (this.currentDb.$client.open) {
      this.currentDb.$client.close();
    }

    let swappedIncoming = false;
    let newDb: Db;
    try {
      await this.renameDbToBeforeRestore(workDbPath);
      swappedIncoming = true;
      await rename(incomingPath, workDbPath);
      await rm(`${incomingPath}-wal`, { force: true }).catch(() => {});
      await rm(`${incomingPath}-shm`, { force: true }).catch(() => {});
      newDb = this.openDbFn(workDbPath, this.deps.migrationsFolder);
    } catch {
      await this.removeDbAndSidecars(incomingPath).catch(() => {});
      if (await exists(`${workDbPath}${BEFORE_RESTORE_SUFFIX}`)) {
        if (swappedIncoming) {
          await this.removeDbAndSidecars(workDbPath).catch(() => {});
        }
        await this.restoreBeforeRestoreFiles(workDbPath);
      }
      const oldDb = this.openDbFn(workDbPath, this.deps.migrationsFolder);
      this.currentDb = oldDb;
      this.folder.db = oldDb;
      if (!this.closed) {
        this.startWatching();
      }
      throw new AppError('INTERNAL', 'errors.restoreFailed');
    }

    this.currentDb = newDb;
    this.folder.db = newDb;
    await this.removeBeforeRestoreFiles(workDbPath).catch(() => {});

    if (this.closed) {
      return;
    }

    this.startWatching();
    this.opts.onExternalChange?.();
    await this.publishNow();
  }

  private async removeDbAndSidecars(dbPath: string): Promise<void> {
    await rm(dbPath, { force: true });
    await rm(`${dbPath}-wal`, { force: true });
    await rm(`${dbPath}-shm`, { force: true });
  }

  private async removeBeforeRestoreFiles(workDbPath: string): Promise<void> {
    await rm(`${workDbPath}${BEFORE_RESTORE_SUFFIX}`, { force: true });
    await rm(`${workDbPath}-wal${BEFORE_RESTORE_SUFFIX}`, { force: true });
    await rm(`${workDbPath}-shm${BEFORE_RESTORE_SUFFIX}`, { force: true });
  }

  private async renameIfExists(from: string, to: string): Promise<void> {
    if (await exists(from)) {
      await rename(from, to);
    }
  }

  private async renameDbToBeforeRestore(workDbPath: string): Promise<void> {
    await rename(workDbPath, `${workDbPath}${BEFORE_RESTORE_SUFFIX}`);
    await Promise.all(
      ['-wal', '-shm'].map((suffix) =>
        this.renameIfExists(
          `${workDbPath}${suffix}`,
          `${workDbPath}${suffix}${BEFORE_RESTORE_SUFFIX}`,
        ),
      ),
    );
  }

  private async restoreBeforeRestoreFiles(workDbPath: string): Promise<void> {
    await rename(`${workDbPath}${BEFORE_RESTORE_SUFFIX}`, workDbPath);
    await Promise.all(
      ['-wal', '-shm'].map((suffix) =>
        this.renameIfExists(
          `${workDbPath}${suffix}${BEFORE_RESTORE_SUFFIX}`,
          `${workDbPath}${suffix}`,
        ),
      ),
    );
  }

  private async drainSwaps(): Promise<void> {
    const pending = this.inFlightSwap;
    if (!pending) {
      return;
    }
    await pending;
    return this.drainSwaps();
  }

  private async doResolveConflict(
    choice: 'useFolder' | 'keepMine',
  ): Promise<void> {
    this.clearTimer('debounce');
    this.clearTimer('retry');

    if (this.inFlightPublish) {
      await this.inFlightPublish;
    }
    if (this.closed) {
      return;
    }

    if (choice === 'useFolder') {
      await this.resolveWithFolder();
      return;
    }

    await this.resolveWithMine();
  }

  /**
   * Stop timers and file/DB watchers, attempt a final publish bounded by
   * `timeoutMs`, release our lock file, and close the SQLite connection.
   */
  close(opts?: { timeoutMs?: number }): Promise<{ published: boolean }> {
    if (this.closePromise) {
      return this.closePromise;
    }
    this.closePromise = this.doClose(opts?.timeoutMs ?? QUIT_TIMEOUT_MS);
    return this.closePromise;
  }

  private async doPublish(): Promise<PublishResult> {
    this.clearTimer('debounce');
    this.clearTimer('retry');

    if (!this.disposed) {
      this.setStatus({ state: 'saving' });
    }

    let res: PublishResult;
    try {
      res = await this.publishFn(this.folder, this.deps);
    } catch (error) {
      res = { kind: 'error', error };
    }

    if (this.disposed) {
      return res;
    }

    if (res.kind === 'published') {
      this.retryDelayMs = RETRY_BASE_MS;
      this.lastSavedAt = res.at;
      this.setStatus({ state: 'saved', at: res.at });
    } else if (res.kind === 'unchanged') {
      this.retryDelayMs = RETRY_BASE_MS;
      this.setStatus({
        state: 'saved',
        at: this.lastSavedAt ?? this.folder.publishedAt,
      });
    } else if (res.kind === 'conflict') {
      this.clearTimer('debounce');
      this.clearTimer('retry');
      this.retryDelayMs = RETRY_BASE_MS;
      this.setStatus({
        state: 'conflict',
        folderBy: res.folderManifest?.publishedBy.machineName ?? null,
        folderAt: res.folderManifest?.publishedAt ?? null,
      });
    } else {
      const reason =
        res.error instanceof Error ? res.error.message : String(res.error);
      this.setStatus({
        state: 'error',
        reason,
        lastSavedAt: this.lastSavedAt,
      });
      this.scheduleRetry();
    }

    return res;
  }

  private async resolveWithFolder(): Promise<void> {
    const manifestRes = await readManifest(this.folder.path);
    if (manifestRes.kind === 'newerFormat') {
      throw new AppError('CONFLICT', 'folder.errors.newerFormat');
    }
    if (manifestRes.kind !== 'ok') {
      throw new Error(`Cannot use folder: manifest is ${manifestRes.kind}`);
    }
    const manifest = manifestRes.manifest;
    // Same guards as openFolder: never adopt another data set or a newer schema.
    if (manifest.folderId !== this.folder.folderId) {
      throw new AppError('CONFLICT', 'errors.folderIdentityChanged');
    }
    const appLatest = latestMigration(this.deps.migrationsFolder);
    if (manifest.schemaVersion > appLatest) {
      throw new AppError('CONFLICT', 'folder.errors.newerSchema');
    }

    const folderDbPath = join(this.folder.path, DB_FILE);
    let actualSha: string;
    try {
      actualSha = await sha256File(folderDbPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`Cannot use folder: ${DB_FILE} is missing`, {
          cause: err,
        });
      }
      throw err;
    }
    if (actualSha !== manifest.sha256) {
      throw new Error(
        `Cannot use folder: ${DB_FILE} SHA-256 mismatch (folder may still be syncing)`,
      );
    }
    if (dbSchemaVersion(folderDbPath) > appLatest) {
      throw new AppError('CONFLICT', 'folder.errors.newerSchema');
    }
    // Refuse before the loser backup so a refused swap leaves nothing behind.
    const workDbPath = join(this.folder.cacheDir, 'work.db');
    assertNoLiveAgents(workDbPath);
    if (this.closed) {
      return;
    }

    const incomingPath = join(this.folder.cacheDir, 'incoming.db');
    await rm(incomingPath, { force: true });
    try {
      await copyFileAtomic(folderDbPath, incomingPath);
      if (this.closed) {
        return;
      }

      const snapPath = join(this.folder.cacheDir, 'snapshot.db');
      await rm(snapPath, { force: true });
      try {
        await snapshotDb(this.currentDb, snapPath);
        await backupConflictLoser(
          this.folder.path,
          snapPath,
          this.deps.machine.machineName,
          this.deps.now(),
        );
      } finally {
        await rm(snapPath, { force: true }).catch(() => {});
      }
      if (this.closed) {
        return;
      }

      this.stopWatch();
      if (this.currentDb.$client.open) {
        this.currentDb.$client.close();
      }

      await rm(`${workDbPath}-wal`, { force: true });
      await rm(`${workDbPath}-shm`, { force: true });
      await rename(incomingPath, workDbPath);
      if (this.closed) {
        return;
      }

      const newDb = this.openDbFn(workDbPath, this.deps.migrationsFolder);
      this.currentDb = newDb;
      this.folder.db = newDb;
      this.folder.publishedAt = manifest.publishedAt;
      this.lastSavedAt = manifest.publishedAt;

      await writeState(this.folder.cacheDir, {
        folderPath: this.folder.path,
        baseRevision: manifest.revision,
        baseSha256: manifest.sha256,
      });
      if (this.closed) {
        return;
      }

      this.startWatching();
      this.retryDelayMs = RETRY_BASE_MS;
      this.setStatus({ state: 'saved', at: manifest.publishedAt });
      this.opts.onExternalChange?.();
    } finally {
      await rm(incomingPath, { force: true }).catch(() => {});
    }
  }

  private async resolveWithMine(): Promise<void> {
    const manifestRes = await readManifest(this.folder.path);
    const folderDbPath = join(this.folder.path, DB_FILE);

    if (manifestRes.kind === 'ok') {
      const manifest = manifestRes.manifest;
      if (await exists(folderDbPath)) {
        await backupConflictLoser(
          this.folder.path,
          folderDbPath,
          manifest.publishedBy.machineName,
          this.deps.now(),
        );
      }
      await writeState(this.folder.cacheDir, {
        folderPath: this.folder.path,
        baseRevision: manifest.revision,
        baseSha256: manifest.sha256,
      });
      this.folder.publishedAt = manifest.publishedAt;
      this.lastSavedAt = manifest.publishedAt;
    } else if (manifestRes.kind === 'newerFormat') {
      throw new Error('Cannot keep mine: folder uses a newer manifest format');
    } else {
      if (await exists(folderDbPath)) {
        await backupConflictLoser(
          this.folder.path,
          folderDbPath,
          'unknown',
          this.deps.now(),
        );
      }
      if (manifestRes.kind === 'invalid') {
        await rm(join(this.folder.path, MANIFEST_FILE), { force: true });
      }
      await writeState(this.folder.cacheDir, {
        folderPath: this.folder.path,
        baseRevision: 0,
        baseSha256: '',
      });
    }

    if (this.closed) {
      return;
    }
    await this.publishNow();
  }

  private async doClose(timeoutMs: number): Promise<{ published: boolean }> {
    this.closed = true;
    this.clearTimer('debounce');
    this.clearTimer('retry');
    this.clearTimer('heartbeat');
    this.stopWatch();

    const finishWork = async (): Promise<PublishResult> => {
      await this.drainSwaps();
      if (!this.currentDb.$client.open) {
        return { kind: 'error', error: new Error('Database closed') };
      }
      return this.publishLatest();
    };

    let published = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    try {
      const result = await Promise.race<PublishResult | 'timeout'>([
        finishWork(),
        new Promise<'timeout'>((resolve) => {
          timeoutHandle = setTimeout(() => resolve('timeout'), timeoutMs);
        }),
      ]);
      if (
        result !== 'timeout' &&
        (result.kind === 'published' || result.kind === 'unchanged')
      ) {
        published = true;
      }
    } finally {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
      }
    }

    this.disposed = true;
    await removeLock(this.folder.path, this.deps.machine.machineId).catch(
      () => {},
    );
    if (this.currentDb.$client.open) {
      this.currentDb.$client.close();
    }

    return { published };
  }

  private setStatus(status: SyncStatus): void {
    this.currentStatus = status;
    this.opts.onStatus?.(status);
  }

  private scheduleRetry(): void {
    if (this.closed || this.currentStatus.state === 'conflict') {
      return;
    }
    this.clearTimer('retry');
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(delay * 2, RETRY_MAX_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closed && this.currentStatus.state !== 'conflict') {
        void this.publishNow();
      }
    }, delay);
  }

  private scheduleHeartbeat(): void {
    if (this.closed) {
      return;
    }
    this.clearTimer('heartbeat');
    this.heartbeatTimer = setTimeout(() => {
      this.heartbeatTimer = null;
      void this.beatLock().finally(() => {
        this.scheduleHeartbeat();
      });
    }, HEARTBEAT_MS);
  }

  private async beatLock(): Promise<void> {
    if (this.closed) {
      return;
    }
    try {
      await writeLock(this.folder.path, {
        machineId: this.deps.machine.machineId,
        machineName: this.deps.machine.machineName,
        openedAt: this.openedAt,
        heartbeatAt: this.deps.now().toISOString(),
      });
    } catch {
      // Transient folder unavailability should not crash the session
    }
  }

  private startWatching(): void {
    this.stopWatch();
    this.stopWatchFn = watchExternalChanges(this.currentDb, () => {
      if (this.closed) {
        return;
      }
      this.markChanged();
      this.opts.onExternalChange?.();
    });
  }

  private stopWatch(): void {
    if (this.stopWatchFn) {
      this.stopWatchFn();
      this.stopWatchFn = null;
    }
  }

  private clearTimer(kind: 'debounce' | 'retry' | 'heartbeat'): void {
    if (kind === 'debounce' && this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    } else if (kind === 'retry' && this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    } else if (kind === 'heartbeat' && this.heartbeatTimer !== null) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
