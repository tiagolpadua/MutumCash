import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDb, type Db } from '@core/db/client';
import { accounts } from '@core/db/schema';
import { exists } from '@core/folder/fsutil';
import {
  dbSchemaVersion,
  latestMigration,
  snapshotDb,
} from '@core/folder/snapshot';

let dir: string;
const openDbs: Db[] = [];

function trackDb(db: Db): Db {
  openDbs.push(db);
  return db;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mutumcash-snapshot-'));
});

afterEach(async () => {
  while (openDbs.length > 0) {
    openDbs.pop()?.$client.close();
  }
  await rm(dir, { recursive: true, force: true });
});

describe('snapshotDb', () => {
  test('snapshot hash is stable without changes', async () => {
    const db = trackDb(openDb(join(dir, 'work.db'), 'drizzle'));

    const hash1 = await snapshotDb(db, join(dir, 'snap1.db'));
    const hash2 = await snapshotDb(db, join(dir, 'snap2.db'));
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash2).toBe(hash1);

    db.$client.pragma('wal_checkpoint(TRUNCATE)');
    const hash3 = await snapshotDb(db, join(dir, 'snap3.db'));
    expect(hash3).toBe(hash1);
  });

  test('snapshot hash changes after a write', async () => {
    const db = trackDb(openDb(join(dir, 'work.db'), 'drizzle'));
    const before = await snapshotDb(db, join(dir, 'before.db'));

    db.insert(accounts)
      .values({ name: 'Checking', type: 'checking', initialBalanceMinor: 0 })
      .run();

    const after = await snapshotDb(db, join(dir, 'after.db'));
    expect(after).not.toBe(before);
  });

  test('snapshot is journal_mode delete with no -wal or -shm files', async () => {
    const db = trackDb(openDb(join(dir, 'work.db'), 'drizzle'));
    const snapPath = join(dir, 'published.db');

    await snapshotDb(db, snapPath);

    expect(await exists(`${snapPath}-wal`)).toBe(false);
    expect(await exists(`${snapPath}-shm`)).toBe(false);
    expect(await readdir(dir)).not.toContain('published.db-wal');
    expect(await readdir(dir)).not.toContain('published.db-shm');

    const snap = new Database(snapPath, { readonly: true });
    try {
      expect(snap.pragma('journal_mode', { simple: true })).toBe('delete');
    } finally {
      snap.close();
    }
  });
});

describe('schema version helpers', () => {
  test('schema versions match after migrate', () => {
    const workPath = join(dir, 'work.db');
    trackDb(openDb(workPath, 'drizzle'));

    const expected = latestMigration('drizzle');
    expect(expected).toBeGreaterThan(0);
    expect(dbSchemaVersion(workPath)).toBe(expected);
  });

  test('dbSchemaVersion returns 0 when __drizzle_migrations table is missing', () => {
    const emptyPath = join(dir, 'empty.db');
    const raw = new Database(emptyPath);
    try {
      raw.exec('CREATE TABLE foo (id INTEGER PRIMARY KEY)');
    } finally {
      raw.close();
    }

    expect(dbSchemaVersion(emptyPath)).toBe(0);
  });

  test('dbSchemaVersion returns 0 when __drizzle_migrations table is empty', () => {
    const emptyMigrationsPath = join(dir, 'empty-migrations.db');
    const raw = new Database(emptyMigrationsPath);
    try {
      raw.exec(
        'CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash TEXT, created_at INTEGER)',
      );
    } finally {
      raw.close();
    }

    expect(dbSchemaVersion(emptyMigrationsPath)).toBe(0);
  });

  test('latestMigration returns 0 when journal has no valid entries', async () => {
    const migrationsDir = join(dir, 'migrations');
    await mkdir(join(migrationsDir, 'meta'), { recursive: true });
    await writeFile(
      join(migrationsDir, 'meta', '_journal.json'),
      JSON.stringify({ version: '7', dialect: 'sqlite', entries: [] }),
    );
    expect(latestMigration(migrationsDir)).toBe(0);

    await writeFile(
      join(migrationsDir, 'meta', '_journal.json'),
      JSON.stringify({ version: '7', dialect: 'sqlite' }),
    );
    expect(latestMigration(migrationsDir)).toBe(0);
  });
});
