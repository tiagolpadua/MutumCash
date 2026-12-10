import { randomUUID } from 'node:crypto';
import { readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { openDb, type Db } from '../db/client';
import * as schema from '../db/schema';
import { assertNoLiveAgents } from './agents';
import { BEFORE_RESTORE_SUFFIX, DB_FILE } from './constants';
import { copyFileAtomic, exists, sha256File } from './fsutil';
import {
  isLockFresh,
  readLock,
  readManifest,
  writeLock,
  writeManifest,
  type Manifest,
} from './manifest';
import { backupConflictLoser } from './publish';
import { dbSchemaVersion, latestMigration, snapshotDb } from './snapshot';
import { cacheDirFor, readState, writeState } from './state';
import type { FolderDeps, LocalState, OpenFolder } from './types';

export type Question =
  | { kind: 'foreignLock'; machineName: string; openedAt: string }
  | { kind: 'stillSyncing' }
  | { kind: 'conflict'; folderBy: string; folderAt: string };

export type Answers = {
  foreignLock: 'open' | 'cancel';
  stillSyncing: 'retry' | 'cancel';
  conflict: 'useFolder' | 'keepMine' | 'cancel';
};

export type Ask = <K extends Question['kind']>(
  q: Extract<Question, { kind: K }>,
) => Promise<Answers[K]>;

export type OpenResult =
  | { kind: 'ok'; folder: OpenFolder; publishNow: boolean }
  | {
      kind:
        | 'unavailable'
        | 'notDataFolder'
        | 'newerFormat'
        | 'newerSchema'
        | 'cancelled';
    };

type ReadyFolder = {
  kind: 'ready';
  manifest: Manifest;
  folderDbPath: string;
};

type ReconcileOutcome =
  | { kind: 'cancelled' }
  | {
      kind: 'ok';
      baseRevision: number;
      baseSha256: string;
      publishNow: boolean;
    };

async function safeSha256File(path: string): Promise<string | null> {
  try {
    return await sha256File(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function safeRealpath(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

async function removeWalSidecars(dbPath: string): Promise<void> {
  await rm(`${dbPath}-wal`, { force: true });
  await rm(`${dbPath}-shm`, { force: true });
}

async function recoverInterruptedRestore(cacheDir: string): Promise<void> {
  const workDbPath = join(cacheDir, 'work.db');
  const beforeRestorePath = `${workDbPath}${BEFORE_RESTORE_SUFFIX}`;
  if (!(await exists(beforeRestorePath))) {
    return;
  }

  if (await exists(workDbPath)) {
    await rm(beforeRestorePath, { force: true });
    await rm(`${workDbPath}-wal${BEFORE_RESTORE_SUFFIX}`, { force: true });
    await rm(`${workDbPath}-shm${BEFORE_RESTORE_SUFFIX}`, { force: true });
    return;
  }

  await removeWalSidecars(workDbPath);
  await rename(beforeRestorePath, workDbPath);
  await Promise.all(
    ['-wal', '-shm'].map(async (suffix) => {
      const backupSidecar = `${workDbPath}${suffix}${BEFORE_RESTORE_SUFFIX}`;
      if (await exists(backupSidecar)) {
        await rename(backupSidecar, `${workDbPath}${suffix}`);
      }
    }),
  );
}

async function snapshotWorkDb(
  workDbPath: string,
  snapPath: string,
): Promise<string> {
  await rm(snapPath, { force: true });
  const sqlite = new Database(workDbPath);
  sqlite.pragma('busy_timeout = 5000');
  const tempDb = drizzle(sqlite, { schema }) as Db;
  try {
    return await snapshotDb(tempDb, snapPath);
  } finally {
    sqlite.close();
  }
}

async function validateAndSyncFolder(
  path: string,
  deps: FolderDeps,
  ask: Ask,
): Promise<
  | Exclude<OpenResult, { kind: 'ok'; folder: OpenFolder; publishNow: boolean }>
  | ReadyFolder
> {
  if (!(await exists(path))) {
    return { kind: 'unavailable' };
  }

  const manifestRes = await readManifest(path);
  if (manifestRes.kind === 'missing' || manifestRes.kind === 'invalid') {
    return { kind: 'notDataFolder' };
  }
  if (manifestRes.kind === 'newerFormat') {
    return { kind: 'newerFormat' };
  }

  const manifest = manifestRes.manifest;
  const appLatest = latestMigration(deps.migrationsFolder);
  if (manifest.schemaVersion > appLatest) {
    return { kind: 'newerSchema' };
  }

  const lock = await readLock(path);
  if (
    lock !== null &&
    lock.machineId !== deps.machine.machineId &&
    isLockFresh(lock, deps.now())
  ) {
    const choice = await ask({
      kind: 'foreignLock',
      machineName: lock.machineName,
      openedAt: lock.openedAt,
    });
    if (choice === 'cancel') {
      return { kind: 'cancelled' };
    }
  }

  const folderDbPath = join(path, DB_FILE);
  const actualSha = await safeSha256File(folderDbPath);
  if (actualSha !== manifest.sha256) {
    const choice = await ask({ kind: 'stillSyncing' });
    if (choice === 'cancel') {
      return { kind: 'cancelled' };
    }
    return validateAndSyncFolder(path, deps, ask);
  }

  if (dbSchemaVersion(folderDbPath) > appLatest) {
    return { kind: 'newerSchema' };
  }

  return { kind: 'ready', manifest, folderDbPath };
}

async function detectCopyOrMove(
  path: string,
  initialManifest: Manifest,
  deps: FolderDeps,
): Promise<{
  folderId: string;
  cacheDir: string;
  manifest: Manifest;
  state: LocalState | null;
}> {
  let manifest = initialManifest;
  let folderId = manifest.folderId;
  let cacheDir = cacheDirFor(deps.userData, folderId);
  let state = await readState(cacheDir);

  if (state !== null) {
    const realNewPath = await realpath(path);
    const realOldPath = await safeRealpath(state.folderPath);
    if (realOldPath !== realNewPath) {
      const oldManifest = await readManifest(state.folderPath).catch(
        () => null,
      );
      if (
        oldManifest?.kind === 'ok' &&
        oldManifest.manifest.folderId === folderId
      ) {
        folderId = randomUUID();
        cacheDir = cacheDirFor(deps.userData, folderId);
        manifest = { ...manifest, folderId };
        await writeManifest(path, manifest);
        state = null;
      }
    }
  }

  return { folderId, cacheDir, manifest, state };
}

async function reconcile(
  path: string,
  folderDbPath: string,
  cacheDir: string,
  manifest: Manifest,
  state: LocalState | null,
  deps: FolderDeps,
  ask: Ask,
): Promise<ReconcileOutcome> {
  const workDbPath = join(cacheDir, 'work.db');
  if (state === null || !(await exists(workDbPath))) {
    assertNoLiveAgents(workDbPath);
    await removeWalSidecars(workDbPath);
    await copyFileAtomic(folderDbPath, workDbPath);
    return {
      kind: 'ok',
      baseRevision: manifest.revision,
      baseSha256: manifest.sha256,
      publishNow: false,
    };
  }

  const snapPath = join(cacheDir, 'snapshot.db');
  const localSha = await snapshotWorkDb(workDbPath, snapPath);
  try {
    const localChanged = localSha !== state.baseSha256;
    const { revision: rev, sha256: sha } = manifest;
    const { baseRevision: baseRev, baseSha256: baseSha } = state;

    if (rev === baseRev && sha === baseSha) {
      return {
        kind: 'ok',
        baseRevision: baseRev,
        baseSha256: baseSha,
        publishNow: localChanged,
      };
    }

    if (rev > baseRev && !localChanged) {
      assertNoLiveAgents(workDbPath);
      await removeWalSidecars(workDbPath);
      await copyFileAtomic(folderDbPath, workDbPath);
      return {
        kind: 'ok',
        baseRevision: rev,
        baseSha256: sha,
        publishNow: false,
      };
    }

    const choice = await ask({
      kind: 'conflict',
      folderBy: manifest.publishedBy.machineName,
      folderAt: manifest.publishedAt,
    });
    if (choice === 'cancel') {
      return { kind: 'cancelled' };
    }

    if (choice === 'useFolder') {
      // Refuse before the backup so a refused replacement leaves nothing behind.
      assertNoLiveAgents(workDbPath);
      await backupConflictLoser(
        path,
        snapPath,
        deps.machine.machineName,
        deps.now(),
      );
      await removeWalSidecars(workDbPath);
      await copyFileAtomic(folderDbPath, workDbPath);
      return {
        kind: 'ok',
        baseRevision: rev,
        baseSha256: sha,
        publishNow: false,
      };
    }

    await backupConflictLoser(
      path,
      folderDbPath,
      manifest.publishedBy.machineName,
      deps.now(),
    );
    return {
      kind: 'ok',
      baseRevision: rev,
      baseSha256: sha,
      publishNow: true,
    };
  } finally {
    await rm(snapPath, { force: true }).catch(() => {});
  }
}

/**
 * List sync-client conflict copies (e.g. `mutumcash-MacBook.db` or
 * `mutumcash (1).db`) in `folder`, excluding `mutumcash.db` and `*.tmp`.
 */
export async function findConflictCopies(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.toLowerCase() !== DB_FILE.toLowerCase() &&
        !entry.name.toLowerCase().endsWith('.tmp') &&
        /^mutumcash.+\.db$/i.test(entry.name),
    )
    .map((entry) => entry.name)
    .toSorted();
}

/**
 * Open an existing MutumCash data folder: validate manifest and schema, check
 * foreign locks, verify `mutumcash.db` SHA-256, detect copied/moved folders,
 * reconcile local cache with folder state, open `work.db`, and take the lock.
 */
export async function openFolder(
  path: string,
  deps: FolderDeps,
  ask: Ask,
): Promise<OpenResult> {
  const validated = await validateAndSyncFolder(path, deps, ask);
  if (validated.kind !== 'ready') {
    return validated;
  }

  const { folderId, cacheDir, manifest, state } = await detectCopyOrMove(
    path,
    validated.manifest,
    deps,
  );

  await recoverInterruptedRestore(cacheDir);

  const outcome = await reconcile(
    path,
    validated.folderDbPath,
    cacheDir,
    manifest,
    state,
    deps,
    ask,
  );
  if (outcome.kind === 'cancelled') {
    return { kind: 'cancelled' };
  }

  const workDbPath = join(cacheDir, 'work.db');
  const db = openDb(workDbPath, deps.migrationsFolder);
  try {
    await writeState(cacheDir, {
      folderPath: path,
      baseRevision: outcome.baseRevision,
      baseSha256: outcome.baseSha256,
    });
    const nowIso = deps.now().toISOString();
    await writeLock(path, {
      machineId: deps.machine.machineId,
      machineName: deps.machine.machineName,
      openedAt: nowIso,
      heartbeatAt: nowIso,
    });
    const conflictCopies = await findConflictCopies(path);
    return {
      kind: 'ok',
      folder: {
        path,
        name: basename(path),
        folderId,
        cacheDir,
        db,
        conflictCopies,
        publishedAt: manifest.publishedAt,
      },
      publishNow: outcome.publishNow,
    };
  } catch (err) {
    db.$client.close();
    throw err;
  }
}
