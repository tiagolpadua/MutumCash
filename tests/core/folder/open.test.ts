import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { acquireAgentLock } from '@core/agent-lock';
import { openDb, type Db } from '@core/db/client';
import { accounts } from '@core/db/schema';
import {
  BACKUPS_DIR,
  DB_FILE,
  LOCK_FILE,
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  STALE_LOCK_MS,
} from '@core/folder/constants';
import { createFolder } from '@core/folder/create';
import { exists } from '@core/folder/fsutil';
import {
  readLock,
  readManifest,
  removeLock,
  writeLock,
  writeManifest,
} from '@core/folder/manifest';
import {
  findConflictCopies,
  openFolder,
  type Ask,
  type Question,
} from '@core/folder/open';
import { publish } from '@core/folder/publish';
import { latestMigration } from '@core/folder/snapshot';
import { readState } from '@core/folder/state';
import type { FolderDeps } from '@core/folder/types';

let root: string;
let userDataA: string;
let userDataB: string;
let folderDir: string;
let currentTime: Date;
const openDbs: Db[] = [];

function trackDb(db: Db): Db {
  openDbs.push(db);
  return db;
}

function makeDepsA(): FolderDeps {
  return {
    userData: userDataA,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '11111111-1111-4111-8111-111111111111',
      machineName: 'MacA',
    },
    appVersion: '1.0.0',
    now: () => currentTime,
  };
}

function makeDepsB(): FolderDeps {
  return {
    userData: userDataB,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '22222222-2222-4222-8222-222222222222',
      machineName: 'LaptopB',
    },
    appVersion: '1.0.0',
    now: () => currentTime,
  };
}

const neverAsk: Ask = async (q) => {
  throw new Error(`Unexpected ask: ${JSON.stringify(q)}`);
};

async function makeFolder(
  dir = folderDir,
  deps = makeDepsA(),
  seedAccounts: string[] = ['Initial'],
): Promise<{ folderId: string; cacheDir: string; publishedAt: string }> {
  const res = await createFolder(dir, deps);
  if (res.kind !== 'ok') {
    throw new Error(`createFolder failed: ${res.kind}`);
  }
  const folder = res.folder;
  try {
    if (seedAccounts.length > 0) {
      for (const name of seedAccounts) {
        folder.db
          .insert(accounts)
          .values({ name, type: 'checking', initialBalanceMinor: 1000 })
          .run();
      }
      const pub = await publish(folder, deps);
      if (pub.kind !== 'published') {
        throw new Error(`publish failed: ${pub.kind}`);
      }
    }
    return {
      folderId: folder.folderId,
      cacheDir: folder.cacheDir,
      publishedAt: folder.publishedAt,
    };
  } finally {
    folder.db.$client.close();
  }
}

function accountNames(db: Db): string[] {
  return db
    .select({ name: accounts.name })
    .from(accounts)
    .all()
    .map((r) => r.name)
    .toSorted();
}

function dbAccountNamesFromFile(dbFile: string): string[] {
  const sqlite = new Database(dbFile, { readonly: true });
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
  root = await mkdtemp(join(tmpdir(), 'mutumcash-open-'));
  userDataA = join(root, 'userDataA');
  userDataB = join(root, 'userDataB');
  folderDir = join(root, 'MyFinances');
  await mkdir(userDataA, { recursive: true });
  await mkdir(userDataB, { recursive: true });
  await mkdir(folderDir, { recursive: true });
  currentTime = new Date(2026, 11, 9, 14, 5, 0);
});

afterEach(async () => {
  while (openDbs.length > 0) {
    openDbs.pop()?.$client.close();
  }
  await rm(root, { recursive: true, force: true });
});

describe('openFolder validation', () => {
  test('missing path is unavailable', async () => {
    const res = await openFolder(
      join(root, 'missing-dir'),
      makeDepsA(),
      neverAsk,
    );
    expect(res).toEqual({ kind: 'unavailable' });
  });

  test('rejects a folder without manifest and writes nothing', async () => {
    await writeFile(join(folderDir, 'notes.txt'), 'hello');

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);

    expect(res).toEqual({ kind: 'notDataFolder' });
    expect(await readdir(folderDir)).toEqual(['notes.txt']);
    expect(await exists(join(userDataA, 'folders'))).toBe(false);
  });

  test('rejects corrupt manifest as notDataFolder', async () => {
    await writeFile(join(folderDir, MANIFEST_FILE), '{corrupt');
    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res).toEqual({ kind: 'notDataFolder' });
  });

  test('newer format and newer schema are refused', async () => {
    await makeFolder();
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');

    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      format: MANIFEST_FORMAT + 1,
    });
    expect(await openFolder(folderDir, makeDepsA(), neverAsk)).toEqual({
      kind: 'newerFormat',
    });

    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      schemaVersion: latestMigration('drizzle') + 1,
    });
    expect(await openFolder(folderDir, makeDepsA(), neverAsk)).toEqual({
      kind: 'newerSchema',
    });
  });

  test('newer dbSchemaVersion in mutumcash.db is refused even if manifest schemaVersion is old', async () => {
    await makeFolder();
    const sqlite = new Database(join(folderDir, DB_FILE));
    try {
      sqlite
        .prepare(
          'INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)',
        )
        .run('future', latestMigration('drizzle') + 1000);
    } finally {
      sqlite.close();
    }

    // Recompute manifest sha256 to match modified db without bumping manifest.schemaVersion
    const { sha256File } = await import('@core/folder/fsutil');
    const manifestRes = await readManifest(folderDir);
    if (manifestRes.kind !== 'ok') throw new Error('expected manifest');
    await writeManifest(folderDir, {
      ...manifestRes.manifest,
      sha256: await sha256File(join(folderDir, DB_FILE)),
    });

    expect(await openFolder(folderDir, makeDepsA(), neverAsk)).toEqual({
      kind: 'newerSchema',
    });
  });
});

describe('openFolder lock check', () => {
  test('fresh foreign lock asks; cancel aborts', async () => {
    await makeFolder();
    const foreignOpenedAt = new Date(
      currentTime.getTime() - 2 * 60_000,
    ).toISOString();
    await writeLock(folderDir, {
      machineId: '22222222-2222-4222-8222-222222222222',
      machineName: 'LaptopB',
      openedAt: foreignOpenedAt,
      heartbeatAt: currentTime.toISOString(),
    });

    const asked: Question[] = [];
    const res = await openFolder(folderDir, makeDepsA(), async (q) => {
      asked.push(q);
      return 'cancel' as never;
    });

    expect(res).toEqual({ kind: 'cancelled' });
    expect(asked).toEqual([
      {
        kind: 'foreignLock',
        machineName: 'LaptopB',
        openedAt: foreignOpenedAt,
      },
    ]);
    expect((await readLock(folderDir))?.machineId).toBe(
      '22222222-2222-4222-8222-222222222222',
    );
  });

  test('fresh foreign lock asks; open proceeds', async () => {
    await makeFolder();
    const foreignOpenedAt = new Date(
      currentTime.getTime() - 2 * 60_000,
    ).toISOString();
    await writeLock(folderDir, {
      machineId: '22222222-2222-4222-8222-222222222222',
      machineName: 'LaptopB',
      openedAt: foreignOpenedAt,
      heartbeatAt: currentTime.toISOString(),
    });

    const asked: Question[] = [];
    const res = await openFolder(folderDir, makeDepsA(), async (q) => {
      asked.push(q);
      return 'open' as never;
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);
    expect(asked).toHaveLength(1);
    expect((await readLock(folderDir))?.machineId).toBe(
      makeDepsA().machine.machineId,
    );
  });

  test('stale lock does not ask', async () => {
    await makeFolder();
    const staleAt = new Date(
      currentTime.getTime() - STALE_LOCK_MS - 1000,
    ).toISOString();
    await writeLock(folderDir, {
      machineId: '22222222-2222-4222-8222-222222222222',
      machineName: 'LaptopB',
      openedAt: staleAt,
      heartbeatAt: staleAt,
    });

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);
    expect((await readLock(folderDir))?.machineId).toBe(
      makeDepsA().machine.machineId,
    );
  });

  test('own machine fresh lock does not ask', async () => {
    await makeFolder();
    await writeLock(folderDir, {
      machineId: makeDepsA().machine.machineId,
      machineName: 'MacA',
      openedAt: currentTime.toISOString(),
      heartbeatAt: currentTime.toISOString(),
    });

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);
  });
});

describe('openFolder sync check', () => {
  test('hash mismatch asks stillSyncing; retry after fix opens', async () => {
    await makeFolder();
    const dbPath = join(folderDir, DB_FILE);
    const originalBytes = await readFile(dbPath);
    await writeFile(dbPath, 'partial-sync-bytes');

    const asked: Question[] = [];
    const res = await openFolder(folderDir, makeDepsB(), async (q) => {
      asked.push(q);
      if (q.kind === 'stillSyncing') {
        await writeFile(dbPath, originalBytes);
        return 'retry' as never;
      }
      throw new Error(`Unexpected question: ${q.kind}`);
    });

    expect(asked).toEqual([{ kind: 'stillSyncing' }]);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);
    expect(accountNames(res.folder.db)).toEqual(['Initial']);
  });

  test('missing mutumcash.db asks stillSyncing; cancel aborts without ENOENT', async () => {
    await makeFolder();
    await rm(join(folderDir, DB_FILE));

    const asked: Question[] = [];
    const res = await openFolder(folderDir, makeDepsB(), async (q) => {
      asked.push(q);
      return 'cancel' as never;
    });

    expect(asked).toEqual([{ kind: 'stillSyncing' }]);
    expect(res).toEqual({ kind: 'cancelled' });
  });
});

describe('openFolder reconcile', () => {
  test('row 1: no local state / no work.db copies folder db and publishNow is false', async () => {
    const { folderId, publishedAt } = await makeFolder(folderDir, makeDepsA(), [
      'FromA',
    ]);

    const res = await openFolder(folderDir, makeDepsB(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(false);
    expect(res.folder.folderId).toBe(folderId);
    expect(res.folder.publishedAt).toBe(publishedAt);
    expect(accountNames(res.folder.db)).toEqual(['FromA']);
  });

  test('row 2: base rev == rev, base sha == sha, local unchanged keeps local and publishNow is false', async () => {
    await makeFolder(folderDir, makeDepsA(), ['Initial']);

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(false);
    expect(accountNames(res.folder.db)).toEqual(['Initial']);
  });

  test('row 3: base rev == rev, base sha == sha, local changed keeps local and publishNow is true', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Initial']);

    const workDb = openDb(join(cacheDir, 'work.db'), 'drizzle');
    workDb
      .insert(accounts)
      .values({
        name: 'UnpublishedLocal',
        type: 'checking',
        initialBalanceMinor: 500,
      })
      .run();
    workDb.$client.close();

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(true);
    expect(accountNames(res.folder.db)).toEqual([
      'Initial',
      'UnpublishedLocal',
    ]);
  });

  test('row 4: rev > base rev, local unchanged replaces work.db and publishNow is false', async () => {
    await makeFolder(folderDir, makeDepsA(), ['Initial']);

    // Machine B opens and publishes rev 3
    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    currentTime = new Date(2026, 11, 9, 14, 10, 0);
    const pubB = await publish(openB.folder, makeDepsB());
    expect(pubB.kind).toBe('published');
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);

    // Machine A reopens without local changes
    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(false);
    expect(accountNames(res.folder.db)).toEqual(['FromB', 'Initial']);
  });

  test('row 5: rev > base rev, local changed asks conflict; useFolder backs up consistent work.db and replaces', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Initial']);

    // Machine B opens and publishes a new account
    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    const publishedAtB = new Date(2026, 11, 9, 14, 10, 0);
    currentTime = publishedAtB;
    const pubB = await publish(openB.folder, makeDepsB());
    if (pubB.kind !== 'published') throw new Error('expected published');
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);

    // Machine A writes locally without publishing (keep a reader transaction open so -wal stays on disk)
    const workPath = join(cacheDir, 'work.db');
    const workDbA = openDb(workPath, 'drizzle');
    const roHolder = new Database(workPath, { readonly: true });
    roHolder.exec('BEGIN; SELECT COUNT(*) FROM accounts;');
    workDbA
      .insert(accounts)
      .values({ name: 'LocalA', type: 'wallet', initialBalanceMinor: 300 })
      .run();
    workDbA.$client.close();
    expect(await exists(`${workPath}-wal`)).toBe(true);
    roHolder.close();

    currentTime = new Date(2026, 11, 9, 14, 15, 0);
    const asked: Question[] = [];
    const res = await openFolder(folderDir, makeDepsA(), async (q) => {
      asked.push(q);
      return 'useFolder' as never;
    });

    expect(asked).toEqual([
      {
        kind: 'conflict',
        folderBy: 'LaptopB',
        folderAt: publishedAtB.toISOString(),
      },
    ]);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(false);
    expect(accountNames(res.folder.db)).toEqual(['FromB', 'Initial']);

    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toEqual(['mutumcash-conflito-MacA-2026-12-09-1415.db']);
    expect(
      dbAccountNamesFromFile(join(folderDir, BACKUPS_DIR, backups[0]!)),
    ).toEqual(['Initial', 'LocalA']);
  });

  test('row 4: refuses to replace work.db while an AI client holds it open', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Initial']);

    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    currentTime = new Date(2026, 11, 9, 14, 10, 0);
    expect((await publish(openB.folder, makeDepsB())).kind).toBe('published');
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);

    const workPath = join(cacheDir, 'work.db');
    const release = acquireAgentLock(workPath);
    try {
      await expect(
        openFolder(folderDir, makeDepsA(), neverAsk),
      ).rejects.toMatchObject({
        name: 'AppError',
        key: 'errors.workCopyBlockedByAgent',
      });
    } finally {
      release();
    }
    expect(dbAccountNamesFromFile(workPath)).toEqual(['Initial']);
    expect(await readLock(folderDir)).toBeNull();
  });

  test('row 5 useFolder: refuses to replace work.db while an AI client holds it open, writing no backup', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Initial']);

    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    currentTime = new Date(2026, 11, 9, 14, 10, 0);
    expect((await publish(openB.folder, makeDepsB())).kind).toBe('published');
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);

    const workPath = join(cacheDir, 'work.db');
    const workDbA = openDb(workPath, 'drizzle');
    workDbA
      .insert(accounts)
      .values({ name: 'LocalA', type: 'wallet', initialBalanceMinor: 300 })
      .run();
    workDbA.$client.close();

    const release = acquireAgentLock(workPath);
    try {
      await expect(
        openFolder(folderDir, makeDepsA(), async () => 'useFolder' as never),
      ).rejects.toMatchObject({ key: 'errors.workCopyBlockedByAgent' });
    } finally {
      release();
    }
    expect(dbAccountNamesFromFile(workPath)).toEqual(['Initial', 'LocalA']);
    expect(await exists(join(folderDir, BACKUPS_DIR))).toBe(false);
  });

  test('row 5: rev > base rev, local changed asks conflict; keepMine backs up folder db and sets publishNow true', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Initial']);

    // Machine B opens and publishes a new account
    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    currentTime = new Date(2026, 11, 9, 14, 10, 0);
    await publish(openB.folder, makeDepsB());
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);

    // Machine A writes locally
    const workDbA = openDb(join(cacheDir, 'work.db'), 'drizzle');
    workDbA
      .insert(accounts)
      .values({ name: 'LocalA', type: 'wallet', initialBalanceMinor: 300 })
      .run();
    workDbA.$client.close();

    currentTime = new Date(2026, 11, 9, 14, 15, 0);
    const res = await openFolder(folderDir, makeDepsA(), async (q) => {
      if (q.kind === 'conflict') return 'keepMine' as never;
      throw new Error(`Unexpected question: ${q.kind}`);
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(true);
    expect(accountNames(res.folder.db)).toEqual(['Initial', 'LocalA']);

    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toEqual(['mutumcash-conflito-LaptopB-2026-12-09-1415.db']);
    expect(
      dbAccountNamesFromFile(join(folderDir, BACKUPS_DIR, backups[0]!)),
    ).toEqual(['FromB', 'Initial']);

    // Subsequent publish passes the guard and pushes LocalA
    const pubA = await publish(res.folder, makeDepsA());
    expect(pubA.kind).toBe('published');
    expect(dbAccountNamesFromFile(join(folderDir, DB_FILE))).toEqual([
      'Initial',
      'LocalA',
    ]);
  });

  test('row 5: conflict cancel aborts without writing backups', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Initial']);

    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    await publish(openB.folder, makeDepsB());
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);

    const workDbA = openDb(join(cacheDir, 'work.db'), 'drizzle');
    workDbA
      .insert(accounts)
      .values({ name: 'LocalA', type: 'wallet', initialBalanceMinor: 300 })
      .run();
    workDbA.$client.close();

    const res = await openFolder(
      folderDir,
      makeDepsA(),
      async () => 'cancel' as never,
    );
    expect(res).toEqual({ kind: 'cancelled' });
    expect(await exists(join(folderDir, BACKUPS_DIR))).toBe(false);
  });

  test('row 6a: rev < base rev asks conflict even when local is unchanged (useFolder & keepMine)', async () => {
    await makeFolder(folderDir, makeDepsA(), ['Rev2']);
    // Snapshot rev 2 manifest and db, then bump to rev 3 so A's baseRevision = 3
    const openA1 = await openFolder(folderDir, makeDepsA(), neverAsk);
    if (openA1.kind !== 'ok') throw new Error('expected ok');
    const rev2ManifestRes = await readManifest(folderDir);
    if (rev2ManifestRes.kind !== 'ok') throw new Error('expected manifest');
    const rev2DbBytes = await readFile(join(folderDir, DB_FILE));

    openA1.folder.db
      .insert(accounts)
      .values({ name: 'Rev3', type: 'checking', initialBalanceMinor: 900 })
      .run();
    await publish(openA1.folder, makeDepsA());
    openA1.folder.db.$client.close();

    // Simulate cloud rollback to rev 2 while A is unchanged at rev 3
    await writeFile(join(folderDir, DB_FILE), rev2DbBytes);
    await writeManifest(folderDir, rev2ManifestRes.manifest);

    // Try useFolder
    currentTime = new Date(2026, 11, 9, 14, 20, 0);
    const asked: Question[] = [];
    const resUse = await openFolder(folderDir, makeDepsA(), async (q) => {
      asked.push(q);
      return 'useFolder' as never;
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.kind).toBe('conflict');
    expect(resUse.kind).toBe('ok');
    if (resUse.kind !== 'ok') return;
    trackDb(resUse.folder.db);
    expect(resUse.publishNow).toBe(false);
    expect(accountNames(resUse.folder.db)).toEqual(['Rev2']);

    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toEqual(['mutumcash-conflito-MacA-2026-12-09-1420.db']);
    expect(
      dbAccountNamesFromFile(join(folderDir, BACKUPS_DIR, backups[0]!)),
    ).toEqual(['Rev2', 'Rev3']);
  });

  test('row 6a: rev < base rev asks conflict even when local is unchanged (keepMine)', async () => {
    await makeFolder(folderDir, makeDepsA(), ['Rev2']);
    const openA1 = await openFolder(folderDir, makeDepsA(), neverAsk);
    if (openA1.kind !== 'ok') throw new Error('expected ok');
    const rev2ManifestRes = await readManifest(folderDir);
    if (rev2ManifestRes.kind !== 'ok') throw new Error('expected manifest');
    const rev2DbBytes = await readFile(join(folderDir, DB_FILE));

    openA1.folder.db
      .insert(accounts)
      .values({ name: 'Rev3', type: 'checking', initialBalanceMinor: 900 })
      .run();
    await publish(openA1.folder, makeDepsA());
    openA1.folder.db.$client.close();

    await writeFile(join(folderDir, DB_FILE), rev2DbBytes);
    await writeManifest(folderDir, rev2ManifestRes.manifest);

    currentTime = new Date(2026, 11, 9, 14, 22, 0);
    const resKeep = await openFolder(folderDir, makeDepsA(), async (q) => {
      if (q.kind === 'conflict') return 'keepMine' as never;
      throw new Error(`Unexpected question: ${q.kind}`);
    });
    expect(resKeep.kind).toBe('ok');
    if (resKeep.kind !== 'ok') return;
    trackDb(resKeep.folder.db);
    expect(resKeep.publishNow).toBe(true);
    expect(accountNames(resKeep.folder.db)).toEqual(['Rev2', 'Rev3']);

    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toEqual(['mutumcash-conflito-MacA-2026-12-09-1422.db']);
    expect(
      dbAccountNamesFromFile(join(folderDir, BACKUPS_DIR, backups[0]!)),
    ).toEqual(['Rev2']);
  });

  test('row 6b: rev == base rev with sha != base sha asks conflict even when local is unchanged (keepMine)', async () => {
    await makeFolder(folderDir, makeDepsA(), ['Initial']);
    const rev2ManifestRes = await readManifest(folderDir);
    if (rev2ManifestRes.kind !== 'ok') throw new Error('expected manifest');

    // Machine B starts from rev 2 and publishes rev 3 with FromB
    const openB = await openFolder(folderDir, makeDepsB(), neverAsk);
    if (openB.kind !== 'ok') throw new Error('expected ok');
    openB.folder.db
      .insert(accounts)
      .values({ name: 'FromB', type: 'checking', initialBalanceMinor: 100 })
      .run();
    await publish(openB.folder, makeDepsB());
    openB.folder.db.$client.close();
    await removeLock(folderDir, makeDepsB().machine.machineId);
    const bManifestRes = await readManifest(folderDir);
    if (bManifestRes.kind !== 'ok') throw new Error('expected manifest');

    // Machine A was at rev 2; overwrite folder with B's db but force revision back to 2 (same rev, different sha)
    await writeManifest(folderDir, {
      ...bManifestRes.manifest,
      revision: rev2ManifestRes.manifest.revision,
    });

    currentTime = new Date(2026, 11, 9, 14, 25, 0);
    const asked: Question[] = [];
    const res = await openFolder(folderDir, makeDepsA(), async (q) => {
      asked.push(q);
      return 'keepMine' as never;
    });

    expect(asked).toHaveLength(1);
    expect(asked[0]?.kind).toBe('conflict');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.publishNow).toBe(true);
    expect(accountNames(res.folder.db)).toEqual(['Initial']);

    const backups = await readdir(join(folderDir, BACKUPS_DIR));
    expect(backups).toEqual(['mutumcash-conflito-LaptopB-2026-12-09-1425.db']);
    expect(
      dbAccountNamesFromFile(join(folderDir, BACKUPS_DIR, backups[0]!)),
    ).toEqual(['FromB', 'Initial']);

    const pubA = await publish(res.folder, makeDepsA());
    expect(pubA.kind).toBe('published');
  });
});

describe('openFolder copy, move, conflict copies and lock', () => {
  test('copied folder gets a new folderId and separate cacheDir', async () => {
    const { folderId: origId } = await makeFolder(folderDir, makeDepsA(), [
      'Orig',
    ]);
    const copyDir = join(root, 'MyFinancesCopy');
    await cp(folderDir, copyDir, { recursive: true });
    // Remove lock if any existed so copy opens cleanly
    await rm(join(copyDir, LOCK_FILE), { force: true });

    const origOpen = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(origOpen.kind).toBe('ok');
    if (origOpen.kind !== 'ok') return;
    trackDb(origOpen.folder.db);
    origOpen.folder.db.$client.close();

    const copyOpen = await openFolder(copyDir, makeDepsA(), neverAsk);
    expect(copyOpen.kind).toBe('ok');
    if (copyOpen.kind !== 'ok') return;
    trackDb(copyOpen.folder.db);

    expect(copyOpen.folder.folderId).not.toBe(origId);
    expect(copyOpen.folder.cacheDir).not.toBe(origOpen.folder.cacheDir);
    expect(accountNames(copyOpen.folder.db)).toEqual(['Orig']);

    const copyManifest = await readManifest(copyDir);
    expect(copyManifest).toMatchObject({
      kind: 'ok',
      manifest: {
        folderId: copyOpen.folder.folderId,
        revision: 2,
      },
    });
    const origManifest = await readManifest(folderDir);
    expect(origManifest).toMatchObject({
      kind: 'ok',
      manifest: {
        folderId: origId,
      },
    });
  });

  test('moved folder keeps its cache and unpublished local change', async () => {
    const { folderId, cacheDir } = await makeFolder(folderDir, makeDepsA(), [
      'Initial',
    ]);
    const workDb = openDb(join(cacheDir, 'work.db'), 'drizzle');
    workDb
      .insert(accounts)
      .values({
        name: 'LocalBeforeMove',
        type: 'wallet',
        initialBalanceMinor: 777,
      })
      .run();
    workDb.$client.close();

    const movedDir = join(root, 'RenamedFinances');
    await rename(folderDir, movedDir);

    const res = await openFolder(movedDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.folder.folderId).toBe(folderId);
    expect(res.folder.cacheDir).toBe(cacheDir);
    expect(res.publishNow).toBe(true);
    expect(accountNames(res.folder.db)).toEqual(['Initial', 'LocalBeforeMove']);

    const state = await readState(cacheDir);
    expect(state?.folderPath).toBe(movedDir);
  });

  test('reports sync-client conflict copies', async () => {
    await makeFolder();
    await writeFile(join(folderDir, 'mutumcash-MacBook.db'), 'x');
    await writeFile(join(folderDir, 'mutumcash (1).db'), 'y');
    await writeFile(join(folderDir, 'mutumcash.db.tmp'), 'z');
    await mkdir(join(folderDir, 'mutumcash-dir.db'), { recursive: true });

    expect(await findConflictCopies(folderDir)).toEqual([
      'mutumcash (1).db',
      'mutumcash-MacBook.db',
    ]);

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(res.folder.conflictCopies).toEqual([
      'mutumcash (1).db',
      'mutumcash-MacBook.db',
    ]);
  });

  test('takes the lock with machineId, machineName, openedAt and heartbeatAt', async () => {
    await makeFolder();
    const deps = makeDepsA();
    const res = await openFolder(folderDir, deps, neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    const lock = await readLock(folderDir);
    expect(lock).toEqual({
      machineId: deps.machine.machineId,
      machineName: deps.machine.machineName,
      openedAt: currentTime.toISOString(),
      heartbeatAt: currentTime.toISOString(),
    });
  });

  test('recovers leftover work.db.before-restore when work.db is missing', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Original']);
    const workDbPath = join(cacheDir, 'work.db');
    const beforeRestorePath = `${workDbPath}.before-restore`;

    await rename(workDbPath, beforeRestorePath);
    expect(await exists(workDbPath)).toBe(false);
    expect(await exists(beforeRestorePath)).toBe(true);

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(accountNames(res.folder.db)).toEqual(['Original']);
    expect(await exists(beforeRestorePath)).toBe(false);
    expect(res.publishNow).toBe(false);
  });

  test('deletes leftover work.db.before-restore when work.db is present and schedules publish', async () => {
    const { cacheDir } = await makeFolder(folderDir, makeDepsA(), ['Original']);
    const workDbPath = join(cacheDir, 'work.db');
    const beforeRestorePath = `${workDbPath}.before-restore`;

    // Simulate a crash right after swapping in the restored db, before removing .before-restore
    await rename(workDbPath, beforeRestorePath);
    const restoredDb = openDb(workDbPath, 'drizzle');
    restoredDb
      .insert(accounts)
      .values({ name: 'Restored', type: 'savings', initialBalanceMinor: 2000 })
      .run();
    restoredDb.$client.close();

    const res = await openFolder(folderDir, makeDepsA(), neverAsk);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    expect(accountNames(res.folder.db)).toEqual(['Restored']);
    expect(await exists(beforeRestorePath)).toBe(false);
    expect(res.publishNow).toBe(true);
  });
});
