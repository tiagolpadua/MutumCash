import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDb, type Db } from '@core/db/client';
import * as schema from '@core/db/schema';
import { accounts } from '@core/db/schema';
import { DB_FILE } from '@core/folder/constants';
import { createFolder } from '@core/folder/create';
import { exists } from '@core/folder/fsutil';
import { readManifest } from '@core/folder/manifest';
import { openFolder, type Ask } from '@core/folder/open';
import { publish } from '@core/folder/publish';
import { FolderSession } from '@core/folder/session';
import { dbSchemaVersion, latestMigration } from '@core/folder/snapshot';
import type { FolderDeps, OpenFolder, PublishResult } from '@core/folder/types';
import { invoke } from '@core/invoke';
import { AppError } from '@shared/errors';

const realSetTimeout = globalThis.setTimeout;

let root: string;
let userData: string;
let folderDir: string;
let currentTime: Date;
const sessions: FolderSession[] = [];
const openDbs: Db[] = [];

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

function makeDeps(): FolderDeps {
  return {
    userData,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '11111111-1111-4111-8111-111111111111',
      machineName: 'MacA',
    },
    appVersion: '1.0.0',
    now: () => currentTime,
  };
}

const neverAsk: Ask = async (q) => {
  throw new Error(`Unexpected ask: ${JSON.stringify(q)}`);
};

async function createSeededSessionFolder(
  seedAccounts: string[] = ['Old'],
): Promise<{ folder: OpenFolder; deps: FolderDeps; initialRevision: number }> {
  const deps = makeDeps();
  const created = await createFolder(folderDir, deps);
  if (created.kind !== 'ok') {
    throw new Error(`createFolder failed: ${created.kind}`);
  }
  for (const name of seedAccounts) {
    created.folder.db
      .insert(accounts)
      .values({ name, type: 'checking', initialBalanceMinor: 1000 })
      .run();
  }
  const pub = await publish(created.folder, deps);
  if (pub.kind !== 'published') {
    throw new Error(`publish failed: ${pub.kind}`);
  }
  created.folder.db.$client.close();

  const opened = await openFolder(folderDir, deps, neverAsk);
  if (opened.kind !== 'ok') {
    throw new Error(`openFolder failed: ${opened.kind}`);
  }
  openDbs.push(opened.folder.db);
  return { folder: opened.folder, deps, initialRevision: pub.revision };
}

function createBackupDbFile(
  fileName: string,
  accountNames: string[],
  migrationsFolder = 'drizzle',
): string {
  const dbPath = join(root, fileName);
  const db = openDb(dbPath, migrationsFolder);
  try {
    for (const name of accountNames) {
      db.insert(accounts)
        .values({ name, type: 'savings', initialBalanceMinor: 5000 })
        .run();
    }
  } finally {
    db.$client.close();
  }
  return dbPath;
}

function listAccountNames(db: Db): string[] {
  return db
    .select({ name: accounts.name })
    .from(accounts)
    .all()
    .map((r) => r.name)
    .toSorted();
}

function listAccountNamesFromFile(dbPath: string): string[] {
  const sqlite = new Database(dbPath, { readonly: true });
  try {
    const rows = sqlite.prepare('SELECT name FROM accounts').all() as Array<{
      name: string;
    }>;
    return rows.map((r) => r.name).toSorted();
  } finally {
    sqlite.close();
  }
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
  root = await mkdtemp(join(tmpdir(), 'mutumcash-restore-'));
  userData = join(root, 'userData');
  folderDir = join(root, 'MyFinances');
  await mkdir(userData, { recursive: true });
  await mkdir(folderDir, { recursive: true });
  currentTime = new Date('2026-12-09T12:00:00.000Z');
  vi.setSystemTime(currentTime);
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    sessions.splice(0).map((s) => s.close({ timeoutMs: 1000 }).catch(() => {})),
  );
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    try {
      if (db.$client.open) db.$client.close();
    } catch {
      // ignore
    }
  }
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 50,
  });
});

describe('FolderSession.restore', () => {
  test('replaces working db, notifies external change, publishes revision + 1, and cleans temp files', async () => {
    const { folder, deps, initialRevision } = await createSeededSessionFolder([
      'Old',
    ]);
    const newDbPath = createBackupDbFile('backup-new.db', ['New']);
    const onExternalChange = vi.fn<() => void>();
    const session = new FolderSession(folder, deps, { onExternalChange });
    sessions.push(session);

    currentTime = new Date('2026-12-09T12:05:00.000Z');
    await session.restore(newDbPath);

    expect(listAccountNames(session.db)).toEqual(['New']);
    expect(onExternalChange).toHaveBeenCalledTimes(1);

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes).toMatchObject({
      kind: 'ok',
      manifest: { revision: initialRevision + 1 },
    });
    expect(listAccountNamesFromFile(join(folderDir, DB_FILE))).toEqual(['New']);

    expect(await exists(join(folder.cacheDir, 'work.db.before-restore'))).toBe(
      false,
    );
    expect(await exists(join(folder.cacheDir, 'incoming.db'))).toBe(false);

    const created = await invoke(session.db, 'accounts.create', {
      name: 'AfterRestore',
      type: 'wallet',
      initialBalanceMinor: 250,
    });
    expect(created.ok).toBe(true);
    expect(listAccountNames(session.db)).toEqual(['AfterRestore', 'New']);
  });

  test('migrates an older-schema backup before swapping', async () => {
    const { folder, deps } = await createSeededSessionFolder(['Old']);
    const session = new FolderSession(folder, deps);
    sessions.push(session);

    // Copy drizzle/ and drop the last migration entry and its SQL file
    const oldMigrationsDir = join(root, 'old-drizzle');
    await cp('drizzle', oldMigrationsDir, { recursive: true });
    const journalPath = join(oldMigrationsDir, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
      version: string;
      dialect: string;
      entries: Array<{
        idx: number;
        version: string;
        when: number;
        tag: string;
        breakpoints: boolean;
      }>;
    };
    expect(journal.entries.length).toBeGreaterThan(1);
    const dropped = journal.entries.pop()!;
    await writeFile(journalPath, JSON.stringify(journal, null, 2));
    await rm(join(oldMigrationsDir, `${dropped.tag}.sql`), { force: true });

    const oldSchemaDbPath = join(root, 'backup-older-schema.db');
    const oldSqlite = new Database(oldSchemaDbPath);
    try {
      const oldDb = drizzle(oldSqlite, { schema });
      migrate(oldDb, { migrationsFolder: oldMigrationsDir });
      oldDb
        .insert(accounts)
        .values({
          name: 'LegacyBackup',
          type: 'savings',
          initialBalanceMinor: 5000,
        })
        .run();
    } finally {
      oldSqlite.close();
    }
    expect(dbSchemaVersion(oldSchemaDbPath)).toBeLessThan(
      latestMigration('drizzle'),
    );

    await session.restore(oldSchemaDbPath);

    const workDbPath = join(folder.cacheDir, 'work.db');
    expect(dbSchemaVersion(workDbPath)).toBe(latestMigration('drizzle'));
    expect(listAccountNames(session.db)).toEqual(['LegacyBackup']);
  });

  test('rolls back cleanly if reopening work.db fails after swap', async () => {
    const { folder, deps } = await createSeededSessionFolder(['Old']);
    const newDbPath = createBackupDbFile('backup-reopen-fail.db', ['New']);
    const onExternalChange = vi.fn<() => void>();

    let failedOnce = false;
    const openDbFn = vi.fn<typeof openDb>((dbPath, migrationsFolder) => {
      if (dbPath.endsWith('work.db') && !failedOnce) {
        failedOnce = true;
        throw new Error('simulated reopen failure');
      }
      return openDb(dbPath, migrationsFolder);
    });

    const session = new FolderSession(folder, deps, {
      onExternalChange,
      openDbFn,
    });
    sessions.push(session);

    await expect(session.restore(newDbPath)).rejects.toMatchObject({
      code: 'INTERNAL',
      key: 'errors.restoreFailed',
    });
    expect(listAccountNames(session.db)).toEqual(['Old']);
    expect(onExternalChange).not.toHaveBeenCalled();

    const cacheEntries = await readdir(folder.cacheDir);
    expect(
      cacheEntries.filter((name) => name.endsWith('.before-restore')),
    ).toEqual([]);

    // Watcher must still be running: an external write to work.db triggers onExternalChange
    const workDbPath = join(folder.cacheDir, 'work.db');
    const ext = new Database(workDbPath);
    try {
      ext
        .prepare(
          "INSERT INTO accounts (name, type, initial_balance_cents) VALUES ('External', 'wallet', 0)",
        )
        .run();
    } finally {
      ext.close();
    }
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onExternalChange).toHaveBeenCalledTimes(1);
  });

  test('aborts before touching work.db if migrating incoming.db fails', async () => {
    const { folder, deps } = await createSeededSessionFolder(['Old']);
    const notADbPath = join(root, 'not-a-db.bin');
    await writeFile(notADbPath, 'this is not a sqlite database');

    const session = new FolderSession(folder, deps);
    sessions.push(session);
    const originalDb = session.db;

    await expect(session.restore(notADbPath)).rejects.toMatchObject({
      code: 'INTERNAL',
      key: 'errors.restoreFailed',
    });

    expect(session.db).toBe(originalDb);
    expect(session.db.$client.open).toBe(true);
    expect(listAccountNames(session.db)).toEqual(['Old']);
    expect(await exists(join(folder.cacheDir, 'incoming.db'))).toBe(false);
    expect(await exists(join(folder.cacheDir, 'work.db.before-restore'))).toBe(
      false,
    );
  });

  test('refuses restore with CONFLICT while session is in conflict state', async () => {
    const { folder, deps } = await createSeededSessionFolder(['Old']);
    const newDbPath = createBackupDbFile('backup-conflict.db', ['New']);

    const publishFn = vi.fn<typeof publish>(async () => ({
      kind: 'conflict',
      folderManifest: null,
    }));
    const session = new FolderSession(folder, deps, { publishFn });
    sessions.push(session);

    await session.publishNow();
    expect(session.status.state).toBe('conflict');

    let caught: unknown;
    try {
      await session.restore(newDbPath);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(caught).toMatchObject({
      code: 'CONFLICT',
      key: 'errors.restoreDuringConflict',
    });
    expect(listAccountNames(session.db)).toEqual(['Old']);
  });

  test('resolves and keeps restored data in work.db when publish fails', async () => {
    const { folder, deps } = await createSeededSessionFolder(['Old']);
    const newDbPath = createBackupDbFile('backup-pub-err.db', ['New']);

    const publishFn = vi.fn<typeof publish>(
      async (): Promise<PublishResult> => ({
        kind: 'error',
        error: new Error('folder offline'),
      }),
    );
    const session = new FolderSession(folder, deps, { publishFn });
    sessions.push(session);

    await expect(session.restore(newDbPath)).resolves.toBeUndefined();
    expect(session.status.state).toBe('error');
    expect(listAccountNames(session.db)).toEqual(['New']);
  });

  test('serializes restore with resolveConflict', async () => {
    const { folder, deps } = await createSeededSessionFolder(['Old']);
    const newDbPath = createBackupDbFile('backup-serial.db', ['New']);
    const order: string[] = [];

    let releaseFirstPublish!: () => void;
    let publishCall = 0;
    const publishFn = vi.fn<typeof publish>(async (f, d) => {
      publishCall += 1;
      const callNum = publishCall;
      order.push(`publish-start-${callNum}`);
      if (callNum === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstPublish = resolve;
        });
      }
      const res = await publish(f, d);
      order.push(`publish-end-${callNum}`);
      return res;
    });

    const session = new FolderSession(folder, deps, { publishFn });
    sessions.push(session);

    const restorePromise = session.restore(newDbPath).then(() => {
      order.push('restore-done');
    });
    const resolvePromise = session.resolveConflict('keepMine').then(() => {
      order.push('resolve-done');
    });

    // Wait for restore to reach its publish call
    await waitForCondition(() => typeof releaseFirstPublish === 'function');
    // resolveConflict must not have started its publish yet
    expect(publishCall).toBe(1);

    releaseFirstPublish();
    await Promise.all([restorePromise, resolvePromise]);

    expect(order.indexOf('restore-done')).toBeLessThan(
      order.indexOf('publish-start-2'),
    );
    expect(order.indexOf('publish-start-2')).toBeLessThan(
      order.indexOf('resolve-done'),
    );
    expect(listAccountNames(session.db)).toEqual(['New']);
  });

  test('close() started during restore waits for restore and publishes', async () => {
    const { folder, deps, initialRevision } = await createSeededSessionFolder([
      'Old',
    ]);
    const newDbPath = createBackupDbFile('backup-close.db', ['New']);

    const session = new FolderSession(folder, deps);
    sessions.push(session);

    const restorePromise = session.restore(newDbPath);
    const closePromise = session.close();

    const [, closeResult] = await Promise.all([restorePromise, closePromise]);

    expect(closeResult).toEqual({ published: true });
    expect(session.db.$client.open).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes).toMatchObject({
      kind: 'ok',
      manifest: { revision: initialRevision + 1 },
    });
    expect(listAccountNamesFromFile(join(folderDir, DB_FILE))).toEqual(['New']);
  });
});
