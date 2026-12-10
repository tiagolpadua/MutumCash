import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { DB_FILE, RECENT_FILE } from '@core/folder/constants';
import { cacheDirFor } from '@core/folder/state';
import {
  NO_WORK_COPY_MESSAGE,
  resolveHeadlessTarget,
} from '../../src/main/headless-db';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function makeUserData(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mutum-headless-db-'));
  tempDirs.push(dir);
  return dir;
}

function writeRecents(
  userData: string,
  entries: Array<{ folderId: string; name: string }>,
): void {
  writeFileSync(
    join(userData, RECENT_FILE),
    JSON.stringify(
      entries.map((e) => ({
        path: `/sync/${e.name}`,
        name: e.name,
        folderId: e.folderId,
        lastOpenedAt: '2026-12-01T00:00:00.000Z',
      })),
    ),
    'utf8',
  );
}

describe('resolveHeadlessTarget', () => {
  test('uses an explicit --db path as-is, even if it does not exist yet', async () => {
    const userData = await makeUserData();
    const db = join(userData, 'custom', 'budget.db');
    const res = await resolveHeadlessTarget({ db, userData });
    expect(res).toEqual({
      ok: true,
      dbPath: db,
      folder: { id: 'cli', name: 'budget' },
    });
  });

  test('falls back to the MutumCash name when --db has no basename', async () => {
    const userData = await makeUserData();
    const res = await resolveHeadlessTarget({ db: '.db', userData });
    expect(res).toMatchObject({ ok: true, folder: { name: 'MutumCash' } });
  });

  test('uses the work copy of the most recent folder when it exists', async () => {
    const userData = await makeUserData();
    writeRecents(userData, [
      { folderId: 'f1', name: 'Home' },
      { folderId: 'f2', name: 'Old' },
    ]);
    const cacheDir = cacheDirFor(userData, 'f1');
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, 'work.db'), '');

    const res = await resolveHeadlessTarget({ userData });
    expect(res).toEqual({
      ok: true,
      dbPath: join(cacheDir, 'work.db'),
      folder: { id: 'f1', name: 'Home' },
    });
  });

  test('fails without touching the disk when there are no recent folders', async () => {
    const userData = await makeUserData();
    const res = await resolveHeadlessTarget({ userData });
    expect(res).toEqual({ ok: false, message: NO_WORK_COPY_MESSAGE });
    expect(NO_WORK_COPY_MESSAGE).toContain(
      'Open MutumCash and choose a data folder first',
    );
    expect(existsSync(join(userData, DB_FILE))).toBe(false);
  });

  test('fails when the recent folder has no work copy yet', async () => {
    const userData = await makeUserData();
    writeRecents(userData, [{ folderId: 'f1', name: 'Home' }]);
    const res = await resolveHeadlessTarget({ userData });
    expect(res.ok).toBe(false);
    expect(existsSync(join(cacheDirFor(userData, 'f1'), 'work.db'))).toBe(
      false,
    );
    expect(existsSync(join(userData, DB_FILE))).toBe(false);
  });
});
