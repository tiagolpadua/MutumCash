import { chmod, cp, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { acquireAgentLock } from '@core/agent-lock';
import { openDb, type Db } from '@core/db/client';
import { accounts } from '@core/db/schema';
import {
  BACKUPS_DIR,
  DB_FILE,
  HEARTBEAT_MS,
  PUBLISH_DEBOUNCE_MS,
  QUIT_TIMEOUT_MS,
  RETRY_BASE_MS,
} from '@core/folder/constants';
import { createFolder } from '@core/folder/create';
import { copyFileAtomic, exists } from '@core/folder/fsutil';
import { readLock, readManifest, writeManifest } from '@core/folder/manifest';
import { openFolder, type Ask } from '@core/folder/open';
import { publish } from '@core/folder/publish';
import { FolderSession } from '@core/folder/session';
import { latestMigration, snapshotDb } from '@core/folder/snapshot';
import { readState } from '@core/folder/state';
import type { FolderDeps, OpenFolder, PublishResult } from '@core/folder/types';
import type { SyncStatus } from '@shared/folder';

const realSetTimeout = globalThis.setTimeout;

let root: string;
let userData: string;
let folderDir: string;
let currentTime: Date;
const sessions: FolderSession[] = [];
const openDbs: Db[] = [];

function makeDeps(
  machineId = '11111111-1111-4111-8111-111111111111',
  machineName = 'MacA',
): FolderDeps {
  return {
    userData,
    migrationsFolder: 'drizzle',
    machine: { machineId, machineName },
    appVersion: '1.0.0',
    now: () => currentTime,
  };
}

const neverAsk: Ask = async (q) => {
  throw new Error(`Unexpected ask: ${JSON.stringify(q)}`);
};

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const check = async (): Promise<void> => {
    if (await predicate()) return;
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for condition in test');
    }
    await new Promise<void>((resolve) => realSetTimeout(resolve, 5));
    return check();
  };
  return check();
}

async function createAndOpen(): Promise<{
  folder: OpenFolder;
  deps: FolderDeps;
}> {
  const deps = makeDeps();
  const created = await createFolder(folderDir, deps);
  if (created.kind !== 'ok') {
    throw new Error(`createFolder failed: ${created.kind}`);
  }
  created.folder.db.$client.close();

  const opened = await openFolder(folderDir, deps, neverAsk);
  if (opened.kind !== 'ok') {
    throw new Error(`openFolder failed: ${opened.kind}`);
  }
  openDbs.push(opened.folder.db);
  return { folder: opened.folder, deps };
}

function makePublishSpy() {
  const results: PublishResult[] = [];
  const inflight: Array<Promise<PublishResult>> = [];
  const fn = vi.fn<typeof publish>(
    async (folder: OpenFolder, deps: FolderDeps) => {
      const p = publish(folder, deps);
      inflight.push(p);
      const res = await p;
      results.push(res);
      return res;
    },
  );

  async function waitForCallCount(count: number): Promise<void> {
    await waitForCondition(() => inflight.length >= count);
    await Promise.all(inflight.slice(0, count));
    await Promise.resolve();
  }

  return { fn, results, inflight, waitForCallCount };
}

/**
 * A publish whose first call takes its snapshot and publishes, then blocks
 * until `releaseFirst()` — simulating an in-flight publish with a stale snapshot.
 */
function makeGatedPublish() {
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  const state = { firstDone: false };
  let calls = 0;
  const fn = vi.fn<typeof publish>(async (f, d) => {
    calls += 1;
    const res = await publish(f, d);
    if (calls === 1) {
      state.firstDone = true;
      await gate;
    }
    return res;
  });
  return {
    fn,
    releaseFirst: () => release(),
    get firstDone() {
      return state.firstDone;
    },
  };
}

async function enterConflict(
  session: FolderSession,
  spy: ReturnType<typeof makePublishSpy>,
  manifestPatch: Record<string, unknown>,
): Promise<void> {
  const manifestRes = await readManifest(folderDir);
  if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
  await writeManifest(folderDir, {
    ...manifestRes.manifest,
    revision: 2,
    publishedAt: '2026-12-09T12:07:00.000Z',
    publishedBy: {
      machineId: '22222222-2222-4222-8222-222222222222',
      machineName: 'LaptopB',
    },
    ...manifestPatch,
  });
  session.db
    .insert(accounts)
    .values({ name: 'LocalData', type: 'wallet', initialBalanceMinor: 111 })
    .run();
  session.markChanged();
  await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
  await spy.waitForCallCount(1);
  expect(session.status.state).toBe('conflict');
}

async function expectLocalKept(session: FolderSession): Promise<void> {
  expect(session.db.$client.open).toBe(true);
  expect(
    session.db
      .select()
      .from(accounts)
      .all()
      .map((a) => a.name),
  ).toEqual(['LocalData']);
  expect(session.status.state).toBe('conflict');
  expect(await exists(join(folderDir, BACKUPS_DIR))).toBe(false);
}

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
    ],
  });
  root = await mkdtemp(join(tmpdir(), 'mutumcash-session-'));
  userData = join(root, 'userData');
  folderDir = join(root, 'MyFinances');
  await mkdir(userData, { recursive: true });
  await mkdir(folderDir, { recursive: true });
  currentTime = new Date('2026-12-09T12:00:00.000Z');
  vi.setSystemTime(currentTime);
});

afterEach(async () => {
  await Promise.all(
    sessions.splice(0).map((s) => s.close({ timeoutMs: 50 }).catch(() => {})),
  );
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    try {
      if (db.$client.open) db.$client.close();
    } catch {
      // ignore
    }
  }
  vi.useRealTimers();
  await chmod(folderDir, 0o755).catch(() => {});
  await rm(root, { recursive: true, force: true });
});

describe('FolderSession', () => {
  test('initial status is saved with manifest publishedAt', async () => {
    const { folder, deps } = await createAndOpen();
    const session = new FolderSession(folder, deps);
    sessions.push(session);

    expect(session.status).toEqual({
      state: 'saved',
      at: folder.publishedAt,
    });
    expect(session.db).toBe(folder.db);
  });

  test('debounces publishes across multiple markChanged calls', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const statuses: SyncStatus[] = [];
    const session = new FolderSession(folder, deps, {
      onStatus: (s) => statuses.push(s),
      publishFn: spy.fn,
    });
    sessions.push(session);

    session.db
      .insert(accounts)
      .values({ name: 'Checking', type: 'checking', initialBalanceMinor: 100 })
      .run();

    session.markChanged();
    await vi.advanceTimersByTimeAsync(2_000);
    session.markChanged();
    await vi.advanceTimersByTimeAsync(2_000);
    session.markChanged();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(spy.fn).not.toHaveBeenCalled();

    currentTime = new Date('2026-12-09T12:00:09.000Z');
    await vi.advanceTimersByTimeAsync(1_000);
    await spy.waitForCallCount(1);

    expect(spy.fn).toHaveBeenCalledTimes(1);
    expect(spy.results[0]).toMatchObject({ kind: 'published', revision: 2 });

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes).toMatchObject({
      kind: 'ok',
      manifest: { revision: 2 },
    });
    expect(statuses).toContainEqual({ state: 'saving' });
    expect(session.status).toEqual({
      state: 'saved',
      at: '2026-12-09T12:00:09.000Z',
    });
  });

  test('publishNow is serialized when called concurrently', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      publishFn: spy.fn,
    });
    sessions.push(session);

    session.db
      .insert(accounts)
      .values({ name: 'Savings', type: 'savings', initialBalanceMinor: 500 })
      .run();

    currentTime = new Date('2026-12-09T12:01:00.000Z');
    const p1 = session.publishNow();
    const p2 = session.publishNow();
    expect(p1).toBe(p2);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(r2);
    expect(r1).toMatchObject({ kind: 'published', revision: 2 });
    expect(spy.fn).toHaveBeenCalledTimes(1);

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes).toMatchObject({
      kind: 'ok',
      manifest: { revision: 2 },
    });
  });

  test('heartbeat refreshes lock every HEARTBEAT_MS', async () => {
    const { folder, deps } = await createAndOpen();
    const lockBefore = await readLock(folderDir);
    expect(lockBefore?.heartbeatAt).toBe('2026-12-09T12:00:00.000Z');

    const session = new FolderSession(folder, deps);
    sessions.push(session);

    currentTime = new Date('2026-12-09T12:01:00.000Z');
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    await waitForCondition(async () => {
      const lock = await readLock(folderDir);
      return lock?.heartbeatAt === '2026-12-09T12:01:00.000Z';
    });

    const lockAfter = await readLock(folderDir);
    expect(lockAfter).toEqual({
      machineId: deps.machine.machineId,
      machineName: deps.machine.machineName,
      openedAt: '2026-12-09T12:00:00.000Z',
      heartbeatAt: '2026-12-09T12:01:00.000Z',
    });
  });

  test.skipIf(process.platform === 'win32')(
    'publish failure keeps local data and retries with backoff',
    async () => {
      const { folder, deps } = await createAndOpen();
      const spy = makePublishSpy();
      const session = new FolderSession(folder, deps, {
        publishFn: spy.fn,
      });
      sessions.push(session);

      session.db
        .insert(accounts)
        .values({
          name: 'OfflineEdit',
          type: 'checking',
          initialBalanceMinor: 999,
        })
        .run();

      await chmod(folderDir, 0o500);
      session.markChanged();
      await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
      await spy.waitForCallCount(1);

      expect(spy.results[0]?.kind).toBe('error');
      expect(session.status).toMatchObject({
        state: 'error',
        lastSavedAt: '2026-12-09T12:00:00.000Z',
      });
      expect(
        session.db
          .select()
          .from(accounts)
          .all()
          .map((a) => a.name),
      ).toEqual(['OfflineEdit']);

      // Retry #1 at +5s (RETRY_BASE_MS)
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS - 1);
      expect(spy.fn).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await spy.waitForCallCount(2);
      expect(spy.results[1]?.kind).toBe('error');

      // Retry #2 at +10s (doubled backoff)
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 2 - 1);
      expect(spy.fn).toHaveBeenCalledTimes(2);

      // Restore permissions before retry #2 fires
      await chmod(folderDir, 0o755);
      currentTime = new Date('2026-12-09T12:00:20.000Z');
      await vi.advanceTimersByTimeAsync(1);
      await spy.waitForCallCount(3);

      expect(spy.results[2]).toMatchObject({ kind: 'published', revision: 2 });
      expect(session.status).toEqual({
        state: 'saved',
        at: '2026-12-09T12:00:20.000Z',
      });

      // Verify folder actually received the local data
      const folderSqlite = new Database(join(folderDir, DB_FILE), {
        readonly: true,
      });
      try {
        const rows = folderSqlite
          .prepare('SELECT name FROM accounts')
          .all() as Array<{ name: string }>;
        expect(rows).toEqual([{ name: 'OfflineEdit' }]);
      } finally {
        folderSqlite.close();
      }
    },
  );

  test('runtime conflict stops auto publish and resolveConflict keepMine publishes', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      publishFn: spy.fn,
    });
    sessions.push(session);

    // Simulate another machine bumping the folder manifest
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      revision: 2,
      publishedAt: '2026-12-09T12:05:00.000Z',
      publishedBy: {
        machineId: '22222222-2222-4222-8222-222222222222',
        machineName: 'LaptopB',
      },
    });

    session.db
      .insert(accounts)
      .values({ name: 'MineOnly', type: 'checking', initialBalanceMinor: 250 })
      .run();
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);

    expect(spy.results[0]?.kind).toBe('conflict');
    expect(session.status).toEqual({
      state: 'conflict',
      folderBy: 'LaptopB',
      folderAt: '2026-12-09T12:05:00.000Z',
    });

    // Further markChanged calls must not auto-publish while in conflict
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS * 3);
    expect(spy.fn).toHaveBeenCalledTimes(1);

    currentTime = new Date('2026-12-09T12:06:00.000Z');
    await session.resolveConflict('keepMine');

    expect(spy.fn).toHaveBeenCalledTimes(2);
    expect(session.status).toEqual({
      state: 'saved',
      at: '2026-12-09T12:06:00.000Z',
    });

    const newManifest = await readManifest(folderDir);
    expect(newManifest).toMatchObject({
      kind: 'ok',
      manifest: { revision: 3 },
    });

    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(
      /^mutumcash-conflito-LaptopB-2026-12-09-\d{4}\.db$/,
    );
  });

  test('resolveConflict useFolder backs up local WAL edits and reloads folder data', async () => {
    const { folder, deps } = await createAndOpen();
    const onExternalChange = vi.fn<() => void>();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      onExternalChange,
      publishFn: spy.fn,
    });
    sessions.push(session);

    // Prepare a remote DB with 'FromOtherMac' and write it to folderDir
    const otherDbPath = join(root, 'other.db');
    const otherDb = openDb(otherDbPath, 'drizzle');
    otherDb
      .insert(accounts)
      .values({
        name: 'FromOtherMac',
        type: 'checking',
        initialBalanceMinor: 777,
      })
      .run();
    const folderDbSnap = join(root, 'other-snap.db');
    const newSha = await snapshotDb(otherDb, folderDbSnap);
    otherDb.$client.close();

    await copyFileAtomic(folderDbSnap, join(folderDir, DB_FILE));
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      revision: 2,
      publishedAt: '2026-12-09T12:07:00.000Z',
      publishedBy: {
        machineId: '22222222-2222-4222-8222-222222222222',
        machineName: 'LaptopB',
      },
      sha256: newSha,
    });

    // Make a local edit in WAL and trigger conflict
    session.db
      .insert(accounts)
      .values({ name: 'LocalLoser', type: 'wallet', initialBalanceMinor: 111 })
      .run();
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);
    expect(session.status.state).toBe('conflict');

    currentTime = new Date('2026-12-09T12:08:00.000Z');
    await session.resolveConflict('useFolder');

    expect(onExternalChange).toHaveBeenCalledTimes(1);
    expect(session.status).toEqual({
      state: 'saved',
      at: '2026-12-09T12:07:00.000Z',
    });
    expect(
      session.db
        .select()
        .from(accounts)
        .all()
        .map((a) => a.name),
    ).toEqual(['FromOtherMac']);
    expect(session.folder.db).toBe(session.db);

    const state = await readState(folder.cacheDir);
    expect(state).toEqual({
      folderPath: folderDir,
      baseRevision: 2,
      baseSha256: newSha,
    });

    // Loser backup must preserve LocalLoser from WAL
    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toHaveLength(1);
    const loserSqlite = new Database(
      join(folderDir, BACKUPS_DIR, backups[0]!),
      { readonly: true },
    );
    try {
      const rows = loserSqlite
        .prepare('SELECT name FROM accounts')
        .all() as Array<{ name: string }>;
      expect(rows).toEqual([{ name: 'LocalLoser' }]);
    } finally {
      loserSqlite.close();
    }
  });

  test('external connection change triggers onExternalChange and debounced publish', async () => {
    const { folder, deps } = await createAndOpen();
    const onExternalChange = vi.fn<() => void>();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      onExternalChange,
      publishFn: spy.fn,
    });
    sessions.push(session);

    const extDb = openDb(join(folder.cacheDir, 'work.db'), 'drizzle');
    openDbs.push(extDb);
    extDb
      .insert(accounts)
      .values({ name: 'FromCli', type: 'wallet', initialBalanceMinor: 42 })
      .run();
    extDb.$client.close();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(onExternalChange).toHaveBeenCalledTimes(1);

    currentTime = new Date('2026-12-09T12:02:00.000Z');
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);

    expect(spy.results[0]).toMatchObject({ kind: 'published', revision: 2 });
  });

  test('close publishes pending changes, releases lock, and closes db', async () => {
    const { folder, deps } = await createAndOpen();
    const session = new FolderSession(folder, deps);
    sessions.push(session);

    session.db
      .insert(accounts)
      .values({
        name: 'BeforeClose',
        type: 'checking',
        initialBalanceMinor: 300,
      })
      .run();
    session.markChanged();

    currentTime = new Date('2026-12-09T12:10:00.000Z');
    const res = await session.close();

    expect(res).toEqual({ published: true });
    expect(session.db.$client.open).toBe(false);
    expect(await exists(join(folderDir, 'mutumcash.lock.json'))).toBe(false);

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes).toMatchObject({
      kind: 'ok',
      manifest: {
        revision: 2,
        publishedAt: '2026-12-09T12:10:00.000Z',
      },
    });
  });

  test('close() after an in-flight publish still publishes writes made after its snapshot', async () => {
    const { folder, deps } = await createAndOpen();
    const gated = makeGatedPublish();
    const session = new FolderSession(folder, deps, {
      publishFn: gated.fn,
    });
    sessions.push(session);

    session.db
      .insert(accounts)
      .values({ name: 'First', type: 'wallet', initialBalanceMinor: 1 })
      .run();
    currentTime = new Date('2026-12-09T12:05:00.000Z');
    void session.publishNow();
    await waitForCondition(() => gated.firstDone);

    // Written after the in-flight snapshot was taken.
    session.db
      .insert(accounts)
      .values({ name: 'Last', type: 'wallet', initialBalanceMinor: 2 })
      .run();

    const closing = session.close();
    gated.releaseFirst();
    expect(await closing).toEqual({ published: true });

    const folderDb = new Database(join(folderDir, DB_FILE), {
      readonly: true,
    });
    try {
      const rows = folderDb
        .prepare('SELECT name FROM accounts ORDER BY name')
        .all() as Array<{ name: string }>;
      expect(rows.map((r) => r.name)).toEqual(['First', 'Last']);
    } finally {
      folderDb.close();
    }
  });

  test('publishLatest (explicit save) waits for an in-flight publish and publishes newer writes', async () => {
    const { folder, deps } = await createAndOpen();
    const gated = makeGatedPublish();
    const session = new FolderSession(folder, deps, {
      publishFn: gated.fn,
    });
    sessions.push(session);

    session.db
      .insert(accounts)
      .values({ name: 'First', type: 'wallet', initialBalanceMinor: 1 })
      .run();
    void session.publishNow();
    await waitForCondition(() => gated.firstDone);
    session.db
      .insert(accounts)
      .values({ name: 'Last', type: 'wallet', initialBalanceMinor: 2 })
      .run();

    const saving = session.publishLatest();
    gated.releaseFirst();
    expect(await saving).toMatchObject({ kind: 'published', revision: 3 });
    expect(gated.fn).toHaveBeenCalledTimes(2);
  });

  test('close() resolves after timeout even if publish hangs', async () => {
    const { folder, deps } = await createAndOpen();
    const hangingPublish = vi.fn<typeof publish>(
      () => new Promise<PublishResult>(() => {}),
    );
    const session = new FolderSession(folder, deps, {
      publishFn: hangingPublish,
    });
    sessions.push(session);

    let settled: { published: boolean } | undefined;
    const closePromise = session
      .close({ timeoutMs: QUIT_TIMEOUT_MS })
      .then((res) => {
        settled = res;
        return res;
      });

    await vi.advanceTimersByTimeAsync(QUIT_TIMEOUT_MS - 1);
    expect(settled).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    const result = await closePromise;

    expect(result).toEqual({ published: false });
    expect(session.db.$client.open).toBe(false);
    expect(await exists(join(folderDir, 'mutumcash.lock.json'))).toBe(false);
  });

  test.skipIf(process.platform === 'win32')(
    'close() returns published: false on error and still closes db when folder is unreachable',
    async () => {
      const { folder, deps } = await createAndOpen();
      const session = new FolderSession(folder, deps);
      sessions.push(session);

      session.db
        .insert(accounts)
        .values({ name: 'CantPush', type: 'wallet', initialBalanceMinor: 10 })
        .run();

      await chmod(folderDir, 0o500);
      const res = await session.close();
      expect(res).toEqual({ published: false });
      expect(session.db.$client.open).toBe(false);
    },
  );

  test('resolveConflict useFolder rejects when folder db SHA-256 mismatches manifest', async () => {
    const { folder, deps } = await createAndOpen();
    const onExternalChange = vi.fn<() => void>();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      onExternalChange,
      publishFn: spy.fn,
    });
    sessions.push(session);

    // Bump manifest with a different sha256 without updating mutumcash.db (partial sync)
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      revision: 2,
      sha256: 'f'.repeat(64),
      publishedAt: '2026-12-09T12:07:00.000Z',
      publishedBy: {
        machineId: '22222222-2222-4222-8222-222222222222',
        machineName: 'LaptopB',
      },
    });

    session.db
      .insert(accounts)
      .values({ name: 'LocalData', type: 'wallet', initialBalanceMinor: 111 })
      .run();
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);
    expect(session.status.state).toBe('conflict');

    await expect(session.resolveConflict('useFolder')).rejects.toThrow(
      /SHA-256 mismatch/i,
    );
    expect(session.db.$client.open).toBe(true);
    expect(
      session.db
        .select()
        .from(accounts)
        .all()
        .map((a) => a.name),
    ).toEqual(['LocalData']);
    expect(session.status.state).toBe('conflict');
    expect(onExternalChange).not.toHaveBeenCalled();
  });

  test('resolveConflict useFolder refuses a folder written by a newer schema', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, { publishFn: spy.fn });
    sessions.push(session);

    await enterConflict(session, spy, {
      schemaVersion: latestMigration('drizzle') + 1,
    });

    await expect(session.resolveConflict('useFolder')).rejects.toMatchObject({
      name: 'AppError',
      key: 'folder.errors.newerSchema',
    });
    await expectLocalKept(session);
  });

  test('resolveConflict useFolder refuses when the folder now holds a different data set (folderId)', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, { publishFn: spy.fn });
    sessions.push(session);

    await enterConflict(session, spy, {
      folderId: '99999999-9999-4999-8999-999999999999',
    });

    await expect(session.resolveConflict('useFolder')).rejects.toMatchObject({
      name: 'AppError',
      key: 'errors.folderIdentityChanged',
    });
    await expectLocalKept(session);
  });

  test('resolveConflict useFolder refuses while an AI client holds work.db open', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, { publishFn: spy.fn });
    sessions.push(session);

    // Folder db unchanged (sha still valid); only the revision moved on.
    await enterConflict(session, spy, {});

    const release = acquireAgentLock(join(folder.cacheDir, 'work.db'));
    try {
      await expect(session.resolveConflict('useFolder')).rejects.toMatchObject({
        name: 'AppError',
        key: 'errors.workCopyBlockedByAgent',
      });
    } finally {
      release();
    }
    await expectLocalKept(session);

    // Once the AI client is gone the same resolution succeeds.
    await session.resolveConflict('useFolder');
    expect(session.status.state).toBe('saved');
  });

  test('close() while resolveConflict useFolder is in flight leaks no db or watcher timer', async () => {
    const { folder, deps } = await createAndOpen();
    const onExternalChange = vi.fn<() => void>();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      onExternalChange,
      publishFn: spy.fn,
    });
    sessions.push(session);

    const otherDbPath = join(root, 'other-race.db');
    const otherDb = openDb(otherDbPath, 'drizzle');
    otherDb
      .insert(accounts)
      .values({
        name: 'FromOtherMac',
        type: 'checking',
        initialBalanceMinor: 777,
      })
      .run();
    const folderDbSnap = join(root, 'other-race-snap.db');
    const newSha = await snapshotDb(otherDb, folderDbSnap);
    otherDb.$client.close();

    await copyFileAtomic(folderDbSnap, join(folderDir, DB_FILE));
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      revision: 2,
      publishedAt: '2026-12-09T12:07:00.000Z',
      publishedBy: {
        machineId: '22222222-2222-4222-8222-222222222222',
        machineName: 'LaptopB',
      },
      sha256: newSha,
    });

    session.db
      .insert(accounts)
      .values({ name: 'LocalLoser', type: 'wallet', initialBalanceMinor: 111 })
      .run();
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);
    expect(session.status.state).toBe('conflict');

    // Start resolveConflict and immediately call close() while it is mid-flight
    const resolvePromise = session.resolveConflict('useFolder');
    const closePromise = session.close();

    await Promise.all([resolvePromise, closePromise]);

    expect(session.db.$client.open).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(onExternalChange).not.toHaveBeenCalled();
  });

  test('folder deleted while open enters error and retries with backoff until restored', async () => {
    const { folder, deps } = await createAndOpen();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      publishFn: spy.fn,
    });
    sessions.push(session);

    const backupCopy = join(root, 'BackupCopy');
    await cp(folderDir, backupCopy, { recursive: true });

    session.db
      .insert(accounts)
      .values({
        name: 'WhileUnmounted',
        type: 'checking',
        initialBalanceMinor: 555,
      })
      .run();

    await rm(folderDir, { recursive: true, force: true });
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);

    expect(spy.results[0]?.kind).toBe('error');
    expect(session.status).toMatchObject({
      state: 'error',
      lastSavedAt: '2026-12-09T12:00:00.000Z',
    });

    // Retry #1 at +5s still errors while folder is gone
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    await spy.waitForCallCount(2);
    expect(spy.results[1]?.kind).toBe('error');
    expect(session.status.state).toBe('error');

    // Restore folder before retry #2 (+10s)
    await cp(backupCopy, folderDir, { recursive: true });
    currentTime = new Date('2026-12-09T12:00:20.000Z');
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 2);
    await spy.waitForCallCount(3);

    expect(spy.results[2]).toMatchObject({ kind: 'published', revision: 2 });
    expect(session.status).toEqual({
      state: 'saved',
      at: '2026-12-09T12:00:20.000Z',
    });
  });

  test.skipIf(process.platform === 'win32')(
    'folder chmod 0o000 while open enters error and retries with backoff until restored',
    async () => {
      const { folder, deps } = await createAndOpen();
      const spy = makePublishSpy();
      const session = new FolderSession(folder, deps, {
        publishFn: spy.fn,
      });
      sessions.push(session);

      session.db
        .insert(accounts)
        .values({
          name: 'WhileChmod000',
          type: 'checking',
          initialBalanceMinor: 333,
        })
        .run();

      await chmod(folderDir, 0o000);
      session.markChanged();
      await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
      await spy.waitForCallCount(1);

      expect(spy.results[0]?.kind).toBe('error');
      expect(session.status.state).toBe('error');

      // Retry #1 at +5s still errors
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
      await spy.waitForCallCount(2);
      expect(spy.results[1]?.kind).toBe('error');

      // Restore permissions before retry #2 (+10s)
      await chmod(folderDir, 0o755);
      currentTime = new Date('2026-12-09T12:00:20.000Z');
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 2);
      await spy.waitForCallCount(3);

      expect(spy.results[2]).toMatchObject({ kind: 'published', revision: 2 });
      expect(session.status).toEqual({
        state: 'saved',
        at: '2026-12-09T12:00:20.000Z',
      });
    },
  );

  test('resolveConflict useFolder leaves currentDb open and usable if staging copy fails', async () => {
    const { folder, deps } = await createAndOpen();
    const onExternalChange = vi.fn<() => void>();
    const spy = makePublishSpy();
    const session = new FolderSession(folder, deps, {
      onExternalChange,
      publishFn: spy.fn,
    });
    sessions.push(session);

    const otherDbPath = join(root, 'other-stage-fail.db');
    const otherDb = openDb(otherDbPath, 'drizzle');
    otherDb
      .insert(accounts)
      .values({
        name: 'FromOtherMac',
        type: 'checking',
        initialBalanceMinor: 777,
      })
      .run();
    const folderDbSnap = join(root, 'other-stage-fail-snap.db');
    const newSha = await snapshotDb(otherDb, folderDbSnap);
    otherDb.$client.close();

    await copyFileAtomic(folderDbSnap, join(folderDir, DB_FILE));
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      revision: 2,
      publishedAt: '2026-12-09T12:07:00.000Z',
      publishedBy: {
        machineId: '22222222-2222-4222-8222-222222222222',
        machineName: 'LaptopB',
      },
      sha256: newSha,
    });

    session.db
      .insert(accounts)
      .values({ name: 'KeepIntact', type: 'wallet', initialBalanceMinor: 111 })
      .run();
    session.markChanged();
    await vi.advanceTimersByTimeAsync(PUBLISH_DEBOUNCE_MS);
    await spy.waitForCallCount(1);
    expect(session.status.state).toBe('conflict');

    // Block staging copy by placing a directory at incoming.db.tmp
    const blockingTmp = join(folder.cacheDir, 'incoming.db.tmp');
    await mkdir(blockingTmp, { recursive: true });
    try {
      await expect(session.resolveConflict('useFolder')).rejects.toThrow(
        /EISDIR|illegal operation/i,
      );
    } finally {
      await rm(blockingTmp, { recursive: true, force: true });
    }

    expect(session.db.$client.open).toBe(true);
    expect(
      session.db
        .select()
        .from(accounts)
        .all()
        .map((a) => a.name),
    ).toEqual(['KeepIntact']);
    expect(session.status.state).toBe('conflict');
    expect(onExternalChange).not.toHaveBeenCalled();
  });
});
