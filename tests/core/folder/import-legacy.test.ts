import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDb, type Db } from '@core/db/client';
import { accounts } from '@core/db/schema';
import { DB_FILE } from '@core/folder/constants';
import { exists } from '@core/folder/fsutil';
import {
  hasLegacyDb,
  importLegacy,
  legacyDbPath,
} from '@core/folder/import-legacy';
import type { FolderDeps } from '@core/folder/types';
import { initializeSettings } from '@core/services/settings';

let root: string;
let userData: string;
let folderDir: string;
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
    now: () => new Date('2026-12-09T12:00:00.000Z'),
  };
}

function createLegacyDb(dbPath: string): void {
  const db = openDb(dbPath, 'drizzle');
  try {
    initializeSettings(db, {
      language: 'pt-BR',
      region: 'BR',
      currency: 'BRL',
    });
    db.insert(accounts)
      .values({
        name: 'Checking',
        type: 'checking',
        initialBalanceMinor: 15000,
      })
      .run();
  } finally {
    db.$client.close();
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mutumcash-import-legacy-'));
  userData = join(root, 'userData');
  folderDir = join(root, 'MyFinances');
  await mkdir(userData, { recursive: true });
  await mkdir(folderDir, { recursive: true });
});

afterEach(async () => {
  while (openDbs.length > 0) {
    openDbs.pop()?.$client.close();
  }
  await rm(root, { recursive: true, force: true });
});

describe('legacyDbPath & hasLegacyDb', () => {
  test('legacyDbPath resolves userData/mutumcash.db', () => {
    expect(legacyDbPath('/tmp/ud')).toBe(join('/tmp/ud', DB_FILE));
  });

  test('hasLegacyDb is true only when mutumcash.db exists', async () => {
    expect(await hasLegacyDb(userData)).toBe(false);

    await writeFile(`${legacyDbPath(userData)}.migrated`, 'old');
    expect(await hasLegacyDb(userData)).toBe(false);

    createLegacyDb(legacyDbPath(userData));
    expect(await hasLegacyDb(userData)).toBe(true);
  });
});

describe('importLegacy', () => {
  test('imports legacy rows and renames the file', async () => {
    const legacyPath = legacyDbPath(userData);
    createLegacyDb(legacyPath);
    await writeFile(`${legacyPath}-wal`, '');
    await writeFile(`${legacyPath}-shm`, '');

    const res = await importLegacy(folderDir, makeDeps());

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    trackDb(res.folder.db);

    const rows = res.folder.db.select().from(accounts).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Checking',
      type: 'checking',
      initialBalanceMinor: 15000,
    });

    expect(await exists(join(folderDir, DB_FILE))).toBe(true);
    expect(await exists(`${legacyPath}.migrated`)).toBe(true);
    expect(await hasLegacyDb(userData)).toBe(false);
    expect(await exists(`${legacyPath}-wal`)).toBe(false);
    expect(await exists(`${legacyPath}-shm`)).toBe(false);
  });

  test('non-empty target leaves legacy untouched', async () => {
    const legacyPath = legacyDbPath(userData);
    createLegacyDb(legacyPath);
    await writeFile(join(folderDir, 'existing.txt'), 'keep');

    const res = await importLegacy(folderDir, makeDeps());

    expect(res).toEqual({ kind: 'notEmpty' });
    expect(await hasLegacyDb(userData)).toBe(true);
    expect(await exists(`${legacyPath}.migrated`)).toBe(false);
  });
});
