import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDb, type Db } from '@core/db/client';
import { accounts, settings } from '@core/db/schema';
import { BACKUPS_DIR, DB_FILE, MANIFEST_FILE } from '@core/folder/constants';
import { createFolder } from '@core/folder/create';
import { exists, sha256File } from '@core/folder/fsutil';
import { readManifest, writeManifest } from '@core/folder/manifest';
import { backupConflictLoser, publish } from '@core/folder/publish';
import { cacheDirFor, readState, writeState } from '@core/folder/state';
import type { FolderDeps } from '@core/folder/types';

let root: string;
let userData: string;
let folderDir: string;
let currentTime: Date;
const openDbs: Db[] = [];

function trackDb(db: Db): Db {
  openDbs.push(db);
  return db;
}

function makeDeps(): FolderDeps {
  return {
    userData,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '11111111-1111-4111-8111-111111111111',
      machineName: 'TestMac',
    },
    appVersion: '1.0.0',
    now: () => currentTime,
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mutumcash-publish-'));
  userData = join(root, 'userData');
  folderDir = join(root, 'MyFinances');
  await mkdir(userData, { recursive: true });
  await mkdir(folderDir, { recursive: true });
  currentTime = new Date('2026-12-09T12:00:00.000Z');
});

afterEach(async () => {
  while (openDbs.length > 0) {
    openDbs.pop()?.$client.close();
  }
  await chmod(folderDir, 0o755).catch(() => {});
  await rm(root, { recursive: true, force: true });
});

describe('state', () => {
  test('cacheDirFor places folder state under userData/folders/<folderId>', () => {
    expect(cacheDirFor('/tmp/ud', 'abc-123')).toBe(
      join('/tmp/ud', 'folders', 'abc-123'),
    );
  });

  test('readState returns null when missing or invalid and round-trips valid state', async () => {
    const cacheDir = cacheDirFor(userData, 'missing-id');
    expect(await readState(cacheDir)).toBeNull();

    const state = {
      folderPath: folderDir,
      baseRevision: 3,
      baseSha256: 'deadbeef',
    };
    await writeState(cacheDir, state);
    expect(await readState(cacheDir)).toEqual(state);

    await writeFile(join(cacheDir, 'state.json'), '{bad json');
    expect(await readState(cacheDir)).toBeNull();
  });
});

describe('createFolder', () => {
  test('createFolder on empty dir publishes revision 1', async () => {
    const deps = makeDeps();
    const res = await createFolder(folderDir, deps);

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.folder.path).toBe(folderDir);
    expect(res.folder.name).toBe(basename(folderDir));
    expect(res.folder.publishedAt).toBe('2026-12-09T12:00:00.000Z');
    expect(res.folder.conflictCopies).toEqual([]);

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes.kind).toBe('ok');
    if (manifestRes.kind !== 'ok') return;

    const dbFile = join(folderDir, DB_FILE);
    expect(manifestRes.manifest.revision).toBe(1);
    expect(manifestRes.manifest.folderId).toBe(res.folder.folderId);
    expect(manifestRes.manifest.sha256).toBe(await sha256File(dbFile));
    expect(manifestRes.manifest.publishedAt).toBe('2026-12-09T12:00:00.000Z');
    expect(manifestRes.manifest.publishedBy).toEqual(deps.machine);

    const publishedSqlite = new Database(dbFile, { readonly: true });
    try {
      const row = publishedSqlite
        .prepare('SELECT COUNT(*) AS cnt FROM settings')
        .get() as { cnt: number };
      expect(row.cnt).toBe(0);
    } finally {
      publishedSqlite.close();
    }

    const state = await readState(res.folder.cacheDir);
    expect(state).toEqual({
      folderPath: folderDir,
      baseRevision: 1,
      baseSha256: manifestRes.manifest.sha256,
    });
  });

  test('createFolder refuses a non-empty folder and writes nothing', async () => {
    await writeFile(join(folderDir, 'notes.txt'), 'hello');
    const deps = makeDeps();

    const res = await createFolder(folderDir, deps);

    expect(res).toEqual({ kind: 'notEmpty' });
    expect(await readdir(folderDir)).toEqual(['notes.txt']);
    expect(await exists(join(userData, 'folders'))).toBe(false);
  });

  test('createFolder with seedFrom copies data and publishes revision 1', async () => {
    const seedPath = join(root, 'seed.db');
    const seedDb = openDb(seedPath, 'drizzle');
    seedDb.insert(settings).values({ key: 'language', value: 'pt-BR' }).run();
    seedDb
      .insert(accounts)
      .values({ name: 'Wallet', type: 'wallet', initialBalanceMinor: 5000 })
      .run();
    seedDb.$client.close();

    const res = await createFolder(folderDir, makeDeps(), seedPath);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    const publishedSqlite = new Database(join(folderDir, DB_FILE), {
      readonly: true,
    });
    try {
      const rows = publishedSqlite
        .prepare('SELECT name, initial_balance_cents AS bal FROM accounts')
        .all() as Array<{ name: string; bal: number }>;
      expect(rows).toEqual([{ name: 'Wallet', bal: 5000 }]);
    } finally {
      publishedSqlite.close();
    }
  });
  test.skipIf(process.platform === 'win32')(
    'createFolder cleans up cacheDir and rethrows if initial publish fails',
    async () => {
      await chmod(folderDir, 0o500);
      try {
        await expect(createFolder(folderDir, makeDeps())).rejects.toThrow(
          /EACCES|permission denied/i,
        );
      } finally {
        await chmod(folderDir, 0o755);
      }

      const foldersRoot = join(userData, 'folders');
      const remaining = (await exists(foldersRoot))
        ? await readdir(foldersRoot)
        : [];
      expect(remaining).toEqual([]);
    },
  );
});

describe('publish', () => {
  test('publish without changes is unchanged', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    trackDb(created.folder.db);

    const res = await publish(created.folder, deps);
    expect(res).toEqual({ kind: 'unchanged' });

    const manifestRes = await readManifest(folderDir);
    expect(manifestRes).toMatchObject({
      kind: 'ok',
      manifest: { revision: 1 },
    });
  });

  test('publish after a write bumps revision', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    const folder = created.folder;
    trackDb(folder.db);

    folder.db
      .insert(accounts)
      .values({ name: 'Checking', type: 'checking', initialBalanceMinor: 1234 })
      .run();

    currentTime = new Date('2026-12-09T12:05:00.000Z');
    const res = await publish(folder, deps);
    expect(res).toEqual({
      kind: 'published',
      revision: 2,
      at: '2026-12-09T12:05:00.000Z',
    });
    expect(folder.publishedAt).toBe('2026-12-09T12:05:00.000Z');

    const dbFile = join(folderDir, DB_FILE);
    const publishedSqlite = new Database(dbFile, { readonly: true });
    try {
      const rows = publishedSqlite
        .prepare('SELECT name, initial_balance_cents AS bal FROM accounts')
        .all() as Array<{ name: string; bal: number }>;
      expect(rows).toEqual([{ name: 'Checking', bal: 1234 }]);
    } finally {
      publishedSqlite.close();
    }

    const state = await readState(folder.cacheDir);
    expect(state?.baseRevision).toBe(2);
    expect(state?.baseSha256).toBe(await sha256File(dbFile));
  });

  test('publish detects folder moved underneath', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    const folder = created.folder;
    trackDb(folder.db);

    const beforeBytes = await readFile(join(folderDir, DB_FILE));
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');

    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      revision: 2,
    });

    folder.db
      .insert(accounts)
      .values({ name: 'LocalOnly', type: 'checking', initialBalanceMinor: 100 })
      .run();

    const res = await publish(folder, deps);
    expect(res).toMatchObject({
      kind: 'conflict',
      folderManifest: { revision: 2 },
    });

    const afterBytes = await readFile(join(folderDir, DB_FILE));
    expect(afterBytes.equals(beforeBytes)).toBe(true);
    expect((await readState(folder.cacheDir))?.baseRevision).toBe(1);
  });

  test('publish detects same revision different hash', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    const folder = created.folder;
    trackDb(folder.db);

    const beforeBytes = await readFile(join(folderDir, DB_FILE));
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');

    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      sha256: '0'.repeat(64),
    });

    folder.db
      .insert(accounts)
      .values({ name: 'LocalOnly', type: 'checking', initialBalanceMinor: 100 })
      .run();

    const res = await publish(folder, deps);
    expect(res).toMatchObject({
      kind: 'conflict',
      folderManifest: { sha256: '0'.repeat(64) },
    });

    const afterBytes = await readFile(join(folderDir, DB_FILE));
    expect(afterBytes.equals(beforeBytes)).toBe(true);
  });

  test('publish detects missing manifest after initial publish', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    const folder = created.folder;
    trackDb(folder.db);

    await rm(join(folderDir, MANIFEST_FILE));
    folder.db
      .insert(accounts)
      .values({ name: 'LocalOnly', type: 'checking', initialBalanceMinor: 100 })
      .run();

    const res = await publish(folder, deps);
    expect(res).toEqual({ kind: 'conflict', folderManifest: null });
  });

  test('publish detects invalid manifest and missing local state as conflict', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    const folder = created.folder;
    trackDb(folder.db);

    folder.db
      .insert(accounts)
      .values({ name: 'LocalOnly', type: 'checking', initialBalanceMinor: 100 })
      .run();

    // Missing local state while remote manifest exists -> conflict
    await rm(join(folder.cacheDir, 'state.json'));
    const missingStateRes = await publish(folder, deps);
    expect(missingStateRes).toMatchObject({
      kind: 'conflict',
      folderManifest: { revision: 1 },
    });

    // Corrupt remote manifest -> conflict with null folderManifest
    await writeFile(join(folderDir, MANIFEST_FILE), '{corrupt');
    const invalidRes = await publish(folder, deps);
    expect(invalidRes).toEqual({ kind: 'conflict', folderManifest: null });

    // Both state.json and mutumcash.json missing -> conflict (never re-initializes rev 1)
    await rm(join(folderDir, MANIFEST_FILE));
    const bothMissingRes = await publish(folder, deps);
    expect(bothMissingRes).toEqual({
      kind: 'conflict',
      folderManifest: null,
    });
  });

  test('publish returns error (not conflict) when folder directory is deleted while open', async () => {
    const deps = makeDeps();
    const created = await createFolder(folderDir, deps);
    expect(created.kind).toBe('ok');
    if (created.kind !== 'ok') return;
    const folder = created.folder;
    trackDb(folder.db);

    const stateBefore = await readState(folder.cacheDir);

    folder.db
      .insert(accounts)
      .values({ name: 'Pending', type: 'checking', initialBalanceMinor: 50 })
      .run();

    await rm(folderDir, { recursive: true, force: true });
    const res = await publish(folder, deps);
    expect(res.kind).toBe('error');
    expect(await readState(folder.cacheDir)).toEqual(stateBefore);
  });

  test.skipIf(process.platform === 'win32')(
    'publish returns error when folder is chmod 0o000 or manifest is unreadable',
    async () => {
      const deps = makeDeps();
      const created = await createFolder(folderDir, deps);
      expect(created.kind).toBe('ok');
      if (created.kind !== 'ok') return;
      const folder = created.folder;
      trackDb(folder.db);

      folder.db
        .insert(accounts)
        .values({ name: 'Pending', type: 'checking', initialBalanceMinor: 50 })
        .run();

      await chmod(folderDir, 0o000);
      try {
        const dirRes = await publish(folder, deps);
        expect(dirRes.kind).toBe('error');
      } finally {
        await chmod(folderDir, 0o755);
      }

      const manifestPath = join(folderDir, MANIFEST_FILE);
      await chmod(manifestPath, 0o000);
      try {
        const fileRes = await publish(folder, deps);
        expect(fileRes.kind).toBe('error');
      } finally {
        await chmod(manifestPath, 0o644);
      }
    },
  );

  test.skipIf(process.platform === 'win32')(
    'publish error leaves state untouched',
    async () => {
      const deps = makeDeps();
      const created = await createFolder(folderDir, deps);
      expect(created.kind).toBe('ok');
      if (created.kind !== 'ok') return;
      const folder = created.folder;
      trackDb(folder.db);

      const stateBefore = await readState(folder.cacheDir);

      folder.db
        .insert(accounts)
        .values({ name: 'Pending', type: 'checking', initialBalanceMinor: 50 })
        .run();

      await chmod(folderDir, 0o500);
      try {
        const res = await publish(folder, deps);
        expect(res.kind).toBe('error');
      } finally {
        await chmod(folderDir, 0o755);
      }

      expect(await readState(folder.cacheDir)).toEqual(stateBefore);
    },
  );
});

describe('backupConflictLoser', () => {
  test('backupConflictLoser names file with machine and minute', async () => {
    const src = join(root, 'loser.db');
    await writeFile(src, 'sqlite-bytes');

    const when = new Date(2026, 11, 9, 14, 5);
    const dest = await backupConflictLoser(folderDir, src, 'MacBook-Pro', when);

    expect(dest).toBe(
      join(
        folderDir,
        BACKUPS_DIR,
        'mutumcash-conflito-MacBook-Pro-2026-12-09-1405.db',
      ),
    );
    expect(await readFile(dest, 'utf8')).toBe('sqlite-bytes');
  });

  test('backupConflictLoser never overwrites an existing backup from the same minute', async () => {
    const when = new Date(2026, 11, 9, 14, 5);
    const srcs = ['first', 'second', 'third'];
    await Promise.all(
      srcs.map((content) => writeFile(join(root, `${content}.db`), content)),
    );
    const dests = [
      await backupConflictLoser(
        folderDir,
        join(root, 'first.db'),
        'MacA',
        when,
      ),
      await backupConflictLoser(
        folderDir,
        join(root, 'second.db'),
        'MacA',
        when,
      ),
      await backupConflictLoser(
        folderDir,
        join(root, 'third.db'),
        'MacA',
        when,
      ),
    ];

    expect(dests.map((d) => basename(d))).toEqual([
      'mutumcash-conflito-MacA-2026-12-09-1405.db',
      'mutumcash-conflito-MacA-2026-12-09-1405-2.db',
      'mutumcash-conflito-MacA-2026-12-09-1405-3.db',
    ]);
    expect(await Promise.all(dests.map((d) => readFile(d, 'utf8')))).toEqual(
      srcs,
    );
  });
});
