import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createBackup } from '@core/backup/create';
import {
  inspectBackup,
  MAX_DB_ENTRY_BYTES,
  MAX_MANIFEST_BYTES,
} from '@core/backup/inspect';
import { openDb, type Db } from '@core/db/client';
import { latestMigration } from '@core/folder/snapshot';
import { createAccount } from '@core/services/accounts';
import { initializeSettings } from '@core/services/settings';
import type { AppError } from '@shared/errors';
import {
  BACKUP_FORMAT_VERSION,
  backupManifestSchema,
} from '@shared/schemas/backup';
import { insertTx } from '../../helpers/db';

function thrown(fn: () => unknown): AppError {
  try {
    fn();
  } catch (err) {
    return err as AppError;
  }
  throw new Error('did not throw');
}

let root: string;
const openDbs: Db[] = [];
const rawDbs: Database.Database[] = [];

function trackDb(db: Db): Db {
  openDbs.push(db);
  return db;
}

function createSampleDb(dbPath: string): Db {
  const db = trackDb(openDb(dbPath, 'drizzle'));
  initializeSettings(db, { language: 'pt-BR', region: 'BR', currency: 'BRL' });
  const account = createAccount(db, {
    name: 'Conta Principal',
    type: 'checking',
    initialBalanceMinor: 10_000,
  });
  insertTx(db, {
    accountId: account.id,
    kind: 'income',
    amountMinor: 5_000,
    date: '2026-12-01',
    paid: true,
    description: 'Salário',
  });
  insertTx(db, {
    accountId: account.id,
    kind: 'expense',
    amountMinor: 1_500,
    date: '2026-12-02',
    paid: true,
    description: 'Café',
  });
  return db;
}

function createValidZipBytes(): {
  manifest: Record<string, unknown>;
  dbBytes: Uint8Array;
  zipPath: string;
} {
  const db = createSampleDb(join(root, 'base.db'));
  const zipPath = join(root, 'valid.zip');
  createBackup(db, {
    outPath: zipPath,
    kind: 'manual',
    appVersion: '1.0.0',
    folder: { id: 'f1', name: 'Finanças' },
    now: new Date('2026-12-08T14:30:00.000Z'),
  });
  const unzipped = unzipSync(readFileSync(zipPath));
  return {
    manifest: JSON.parse(strFromU8(unzipped['manifest.json']!)) as Record<
      string,
      unknown
    >,
    dbBytes: unzipped['mutumcash.db']!,
    zipPath,
  };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mc-backup-'));
});

afterEach(() => {
  while (rawDbs.length > 0) {
    try {
      rawDbs.pop()?.close();
    } catch {
      // ignore already closed handles
    }
  }
  while (openDbs.length > 0) {
    try {
      openDbs.pop()?.$client.close();
    } catch {
      // ignore already closed handles
    }
  }
  rmSync(root, { recursive: true, force: true });
});

describe('createBackup and inspectBackup', () => {
  test('exposes size cap constants', () => {
    expect(MAX_DB_ENTRY_BYTES).toBe(2 * 1024 ** 3);
    expect(MAX_MANIFEST_BYTES).toBe(64 * 1024);
  });

  test('round trips a file-backed database with manifest and counts', () => {
    const dbPath = join(root, 'work.db');
    const db = createSampleDb(dbPath);
    const outPath = join(root, 'out', 'mutumcash-backup-2026-12-08-1430.zip');
    mkdirSync(join(root, 'out'), { recursive: true });
    const now = new Date('2026-12-08T14:30:00.000Z');

    const result = createBackup(db, {
      outPath,
      kind: 'manual',
      appVersion: '1.0.0',
      folder: { id: 'f1', name: 'Finanças' },
      now,
    });

    expect(existsSync(outPath)).toBe(true);
    expect(result).toEqual({
      path: outPath,
      createdAt: '2026-12-08T14:30:00.000Z',
      sizeBytes: readFileSync(outPath).byteLength,
    });

    const entries = unzipSync(readFileSync(outPath));
    expect(Object.keys(entries).toSorted()).toEqual([
      'manifest.json',
      'mutumcash.db',
    ]);

    const parsedManifest = backupManifestSchema.parse(
      JSON.parse(strFromU8(entries['manifest.json']!)),
    );
    const expectedSchemaVersion = latestMigration('drizzle');
    expect(parsedManifest).toEqual({
      format: 'mutumcash-backup',
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '1.0.0',
      schemaVersion: expectedSchemaVersion,
      createdAt: '2026-12-08T14:30:00.000Z',
      kind: 'manual',
      folderId: 'f1',
      folderName: 'Finanças',
    });

    const workDir = join(root, 'inspect-work');
    const inspected = inspectBackup(outPath, {
      workDir,
      appSchemaVersion: expectedSchemaVersion,
    });
    expect(inspected.manifest).toEqual(parsedManifest);
    expect(inspected.counts).toEqual({ accounts: 1, transactions: 2 });
    expect(inspected.extractedDbPath).toBe(join(workDir, 'mutumcash.db'));
    expect(existsSync(inspected.extractedDbPath)).toBe(true);
  });

  test('produces a consistent snapshot when another connection holds an uncommitted write transaction', () => {
    const dbPath = join(root, 'concurrent.db');
    const db = createSampleDb(dbPath);

    const conn2 = new Database(dbPath);
    rawDbs.push(conn2);
    conn2.exec('BEGIN IMMEDIATE');
    conn2
      .prepare(
        "INSERT INTO accounts (name, type, initial_balance_cents) VALUES ('Uncommitted', 'checking', 0)",
      )
      .run();

    const outPath = join(root, 'consistent.zip');
    createBackup(db, {
      outPath,
      kind: 'auto',
      appVersion: '1.0.0',
      folder: { id: 'f1', name: 'Finanças' },
      now: new Date('2026-12-08T15:00:00.000Z'),
    });

    conn2.exec('ROLLBACK');

    const inspected = inspectBackup(outPath, {
      workDir: join(root, 'work'),
      appSchemaVersion: latestMigration('drizzle'),
    });
    expect(inspected.counts).toEqual({ accounts: 1, transactions: 2 });
  });

  test('supports output paths with apostrophes and unicode characters', () => {
    const db = createSampleDb(join(root, 'unicode.db'));
    const specialDir = join(root, "Tiago's ção");
    mkdirSync(specialDir, { recursive: true });
    const outPath = join(specialDir, "backup Tiago's ção.zip");

    const result = createBackup(db, {
      outPath,
      kind: 'manual',
      appVersion: '1.0.0',
      folder: { id: 'f1', name: "Tiago's ção" },
      now: new Date('2026-12-08T16:00:00.000Z'),
    });

    expect(existsSync(result.path)).toBe(true);
    const inspected = inspectBackup(outPath, {
      workDir: join(root, "inspect Tiago's ção"),
      appSchemaVersion: latestMigration('drizzle'),
    });
    expect(inspected.counts).toEqual({ accounts: 1, transactions: 2 });
    expect(readdirSync(specialDir)).toEqual(["backup Tiago's ção.zip"]);
  });

  test('throws errors.backupWriteFailed and leaves no temp files when output directory does not exist', () => {
    const db = createSampleDb(join(root, 'fail.db'));
    const outPath = join(root, 'missing-dir', 'backup.zip');

    const err = thrown(() =>
      createBackup(db, {
        outPath,
        kind: 'manual',
        appVersion: '1.0.0',
        folder: { id: 'f1', name: 'Finanças' },
        now: new Date('2026-12-08T16:00:00.000Z'),
      }),
    );

    expect(err.code).toBe('INTERNAL');
    expect(err.key).toBe('errors.backupWriteFailed');
    expect(err.params).toEqual({ path: outPath });
    expect(
      readdirSync(root).filter(
        (name) => name.endsWith('.tmp') || name.endsWith('.db.tmp'),
      ),
    ).toEqual([]);
  });

  test('leaves no temp files in parent directory when rename/write fails in existing directory', () => {
    const db = createSampleDb(join(root, 'fail-existing.db'));
    const targetAsDir = join(root, 'already-a-dir.zip');
    mkdirSync(targetAsDir);

    const err = thrown(() =>
      createBackup(db, {
        outPath: targetAsDir,
        kind: 'manual',
        appVersion: '1.0.0',
        folder: { id: 'f1', name: 'Finanças' },
        now: new Date('2026-12-08T16:00:00.000Z'),
      }),
    );

    expect(err.code).toBe('INTERNAL');
    expect(err.key).toBe('errors.backupWriteFailed');
    expect(
      readdirSync(root).filter(
        (name) => name.endsWith('.tmp') || name.endsWith('.db.tmp'),
      ),
    ).toEqual([]);
  });
});

describe('inspectBackup validation and rejection cases', () => {
  test('rejects a plain text file renamed to .zip', () => {
    const badPath = join(root, 'not-a-zip.zip');
    writeFileSync(badPath, 'hello world');

    const err = thrown(() =>
      inspectBackup(badPath, {
        workDir: join(root, 'w1'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('VALIDATION');
    expect(err.key).toBe('errors.backupInvalid');
  });

  test('rejects a zip without manifest.json', () => {
    const { dbBytes } = createValidZipBytes();
    const badPath = join(root, 'no-manifest.zip');
    writeFileSync(badPath, zipSync({ 'mutumcash.db': dbBytes }));

    const err = thrown(() =>
      inspectBackup(badPath, {
        workDir: join(root, 'w2'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('VALIDATION');
    expect(err.key).toBe('errors.backupInvalid');
  });

  test('rejects a manifest with invalid format or missing folderId', () => {
    const { manifest, dbBytes } = createValidZipBytes();

    const badFormatPath = join(root, 'bad-format.zip');
    writeFileSync(
      badFormatPath,
      zipSync({
        'manifest.json': strToU8(JSON.stringify({ ...manifest, format: 'x' })),
        'mutumcash.db': dbBytes,
      }),
    );
    const err1 = thrown(() =>
      inspectBackup(badFormatPath, {
        workDir: join(root, 'w3'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err1.code).toBe('VALIDATION');
    expect(err1.key).toBe('errors.backupInvalid');

    const { folderId: _omitted, ...withoutFolderId } = manifest;
    const noFolderIdPath = join(root, 'no-folder-id.zip');
    writeFileSync(
      noFolderIdPath,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(withoutFolderId)),
        'mutumcash.db': dbBytes,
      }),
    );
    const err2 = thrown(() =>
      inspectBackup(noFolderIdPath, {
        workDir: join(root, 'w4'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err2.code).toBe('VALIDATION');
    expect(err2.key).toBe('errors.backupInvalid');
  });

  test('rejects formatVersion: 2 with CONFLICT and errors.backupNewerFormat', () => {
    const { manifest, dbBytes } = createValidZipBytes();
    const newerPath = join(root, 'newer-format.zip');
    writeFileSync(
      newerPath,
      zipSync({
        'manifest.json': strToU8(
          JSON.stringify({ ...manifest, formatVersion: 2 }),
        ),
        'mutumcash.db': dbBytes,
      }),
    );

    const err = thrown(() =>
      inspectBackup(newerPath, {
        workDir: join(root, 'w5'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('CONFLICT');
    expect(err.key).toBe('errors.backupNewerFormat');
  });

  test('rejects a zip with an extra entry such as photos/a.jpg', () => {
    const { manifest, dbBytes } = createValidZipBytes();
    const extraPath = join(root, 'extra-entry.zip');
    writeFileSync(
      extraPath,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'mutumcash.db': dbBytes,
        'photos/a.jpg': strToU8('fake-jpg'),
      }),
    );

    const err = thrown(() =>
      inspectBackup(extraPath, {
        workDir: join(root, 'w6'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('VALIDATION');
    expect(err.key).toBe('errors.backupInvalid');
  });

  test('rejects an oversized manifest entry', () => {
    const { manifest, dbBytes } = createValidZipBytes();
    const oversizedPath = join(root, 'oversized-manifest.zip');
    const hugeManifest = {
      ...manifest,
      folderName: 'a'.repeat(MAX_MANIFEST_BYTES + 1024),
    };
    writeFileSync(
      oversizedPath,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(hugeManifest)),
        'mutumcash.db': dbBytes,
      }),
    );

    const err = thrown(() =>
      inspectBackup(oversizedPath, {
        workDir: join(root, 'w-oversized'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('VALIDATION');
    expect(err.key).toBe('errors.backupInvalid');
  });

  test('rejects a database with corrupted bytes in the middle', () => {
    const { manifest, dbBytes } = createValidZipBytes();
    const corrupted = new Uint8Array(dbBytes);
    const mid = Math.floor(corrupted.length / 2);
    for (let i = 0; i < 64 && mid + i < corrupted.length; i++) {
      corrupted[mid + i] = corrupted[mid + i]! ^ 0xff;
    }

    const corruptPath = join(root, 'corrupt-db.zip');
    writeFileSync(
      corruptPath,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'mutumcash.db': corrupted,
      }),
    );

    const err = thrown(() =>
      inspectBackup(corruptPath, {
        workDir: join(root, 'w7'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('VALIDATION');
    expect(err.key).toBe('errors.backupInvalid');
  });

  test('rejects a plain SQLite database without MutumCash tables', () => {
    const { manifest } = createValidZipBytes();
    const plainDbPath = join(root, 'plain.db');
    const plain = new Database(plainDbPath);
    plain.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY, val TEXT)');
    plain.close();

    const plainZipPath = join(root, 'plain-db.zip');
    writeFileSync(
      plainZipPath,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'mutumcash.db': readFileSync(plainDbPath),
      }),
    );

    const err = thrown(() =>
      inspectBackup(plainZipPath, {
        workDir: join(root, 'w8'),
        appSchemaVersion: latestMigration('drizzle'),
      }),
    );
    expect(err.code).toBe('VALIDATION');
    expect(err.key).toBe('errors.backupInvalid');
  });

  test('rejects when real database schema version exceeds appSchemaVersion with CONFLICT and errors.backupNewerSchema', () => {
    const { zipPath } = createValidZipBytes();
    const realVersion = latestMigration('drizzle');

    const err = thrown(() =>
      inspectBackup(zipPath, {
        workDir: join(root, 'w9'),
        appSchemaVersion: realVersion - 1,
      }),
    );
    expect(err.code).toBe('CONFLICT');
    expect(err.key).toBe('errors.backupNewerSchema');
  });
});
