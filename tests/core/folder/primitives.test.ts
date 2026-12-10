import { createHash } from 'node:crypto';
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
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  BACKUPS_DIR,
  DB_FILE,
  HEARTBEAT_MS,
  LOCK_FILE,
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  PUBLISH_DEBOUNCE_MS,
  QUIT_TIMEOUT_MS,
  RECENT_MAX,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  STALE_LOCK_MS,
} from '@core/folder/constants';
import {
  copyFileAtomic,
  exists,
  isEmptyDir,
  readJson,
  sha256File,
  writeFileAtomic,
} from '@core/folder/fsutil';
import { loadMachine } from '@core/folder/machine';
import {
  isLockFresh,
  readLock,
  readManifest,
  removeLock,
  writeLock,
  writeManifest,
  type Lock,
  type Manifest,
} from '@core/folder/manifest';
import {
  clearRecents,
  readRecents,
  removeRecent,
  touchRecent,
} from '@core/folder/recent';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const okTrueParser = (x: unknown): { ok: true } | null =>
  typeof x === 'object' && x !== null && 'ok' in x && x.ok === true
    ? { ok: true }
    : null;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mutumcash-folder-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('constants', () => {
  test('expose expected file names, limits, and timings', () => {
    expect(DB_FILE).toBe('mutumcash.db');
    expect(MANIFEST_FILE).toBe('mutumcash.json');
    expect(LOCK_FILE).toBe('mutumcash.lock.json');
    expect(BACKUPS_DIR).toBe('backups');
    expect(MANIFEST_FORMAT).toBe(1);
    expect(RECENT_MAX).toBe(10);
    expect(PUBLISH_DEBOUNCE_MS).toBe(5_000);
    expect(HEARTBEAT_MS).toBe(60_000);
    expect(STALE_LOCK_MS).toBe(15 * 60_000);
    expect(RETRY_BASE_MS).toBe(5_000);
    expect(RETRY_MAX_MS).toBe(300_000);
    expect(QUIT_TIMEOUT_MS).toBe(10_000);
  });
});

describe('fsutil', () => {
  test('writeFileAtomic leaves no .tmp and replaces content', async () => {
    const file = join(dir, 'data.txt');
    await writeFileAtomic(file, 'first');
    expect(await readFile(file, 'utf8')).toBe('first');

    await writeFileAtomic(file, Buffer.from('second'));
    expect(await readFile(file, 'utf8')).toBe('second');
    expect(await readdir(dir)).toEqual(['data.txt']);
  });

  test('copyFileAtomic copies bytes and leaves no .tmp', async () => {
    const src = join(dir, 'src.bin');
    const dest = join(dir, 'sub', 'dest.bin');
    const bytes = Buffer.from([1, 2, 3, 4, 5]);
    await writeFile(src, bytes);

    await copyFileAtomic(src, dest);
    expect(await readFile(dest)).toEqual(bytes);
    expect(await readdir(join(dir, 'sub'))).toEqual(['dest.bin']);

    await expect(
      copyFileAtomic(join(dir, 'missing.bin'), dest),
    ).rejects.toThrow(/ENOENT/);
    expect(await readdir(join(dir, 'sub'))).toEqual(['dest.bin']);
  });

  test('sha256File matches crypto of the bytes', async () => {
    const file = join(dir, 'blob.bin');
    const bytes = Buffer.alloc(128 * 1024, 0xab);
    await writeFile(file, bytes);

    const expected = createHash('sha256').update(bytes).digest('hex');
    expect(await sha256File(file)).toBe(expected);
  });

  test('readJson returns null for missing, invalid JSON, or rejected parser', async () => {
    expect(await readJson(join(dir, 'missing.json'), okTrueParser)).toBeNull();

    const badJson = join(dir, 'bad.json');
    await writeFile(badJson, '{', 'utf8');
    expect(await readJson(badJson, okTrueParser)).toBeNull();

    const wrongShape = join(dir, 'wrong.json');
    await writeFile(wrongShape, JSON.stringify({ ok: false }), 'utf8');
    expect(await readJson(wrongShape, okTrueParser)).toBeNull();

    const good = join(dir, 'good.json');
    await writeFile(good, JSON.stringify({ ok: true }), 'utf8');
    expect(await readJson(good, okTrueParser)).toEqual({ ok: true });
  });

  test('exists and isEmptyDir handle present, empty, non-empty, and missing paths', async () => {
    const missing = join(dir, 'missing');
    expect(await exists(missing)).toBe(false);
    expect(await isEmptyDir(missing)).toBe(false);

    const empty = join(dir, 'empty');
    await mkdir(empty);
    expect(await exists(empty)).toBe(true);
    expect(await isEmptyDir(empty)).toBe(true);

    const file = join(empty, 'item.txt');
    await writeFile(file, 'hi', 'utf8');
    expect(await isEmptyDir(empty)).toBe(false);
    expect(await isEmptyDir(file)).toBe(false);
  });

  test('isEmptyDir ignores OS metadata files (.DS_Store, desktop.ini, Thumbs.db)', async () => {
    const shown = join(dir, 'shown-by-finder');
    await mkdir(shown);
    await writeFile(join(shown, '.DS_Store'), 'x');
    await writeFile(join(shown, 'desktop.ini'), 'x');
    await writeFile(join(shown, 'Thumbs.db'), 'x');
    expect(await isEmptyDir(shown)).toBe(true);

    await writeFile(join(shown, 'notes.txt'), 'x');
    expect(await isEmptyDir(shown)).toBe(false);
  });
});

describe('machine', () => {
  test('creates machine.json when missing and preserves machineId across reloads', async () => {
    const first = await loadMachine(dir, 'laptop-a');
    expect(first.machineId).toMatch(UUID_RE);
    expect(first.machineName).toBe('laptop-a');

    const second = await loadMachine(dir, 'laptop-b');
    expect(second.machineId).toBe(first.machineId);
    expect(second.machineName).toBe('laptop-b');

    const same = await loadMachine(dir, 'laptop-b');
    expect(same).toEqual({
      machineId: first.machineId,
      machineName: 'laptop-b',
    });

    const persisted = JSON.parse(
      await readFile(join(dir, 'machine.json'), 'utf8'),
    ) as { machineId: string; machineName: string };
    expect(persisted).toEqual({
      machineId: first.machineId,
      machineName: 'laptop-b',
    });
  });

  test('corrupt machine.json generates a new uuid and rewrites file', async () => {
    const machinePath = join(dir, 'machine.json');
    await writeFile(machinePath, '{', 'utf8');

    const machine = await loadMachine(dir, 'workstation');
    expect(machine.machineId).toMatch(UUID_RE);
    expect(machine.machineName).toBe('workstation');

    const persisted = JSON.parse(await readFile(machinePath, 'utf8')) as {
      machineId: string;
      machineName: string;
    };
    expect(persisted).toEqual(machine);
  });
});

describe('recent', () => {
  test('corrupt or wrong-shape recent.json reads as empty array', async () => {
    await writeFile(join(dir, 'recent.json'), '{', 'utf8');
    expect(await readRecents(dir)).toEqual([]);

    await writeFile(
      join(dir, 'recent.json'),
      JSON.stringify({ wrong: true }),
      'utf8',
    );
    expect(await readRecents(dir)).toEqual([]);
  });

  test('touchRecent dedupes by folderId and path and caps at 10', async () => {
    await Array.from({ length: 12 }, (_, idx) => idx + 1).reduce<
      Promise<unknown>
    >(
      (prev, i) =>
        prev.then(() =>
          touchRecent(
            dir,
            {
              path: `/vaults/v${i}`,
              name: `Vault ${i}`,
              folderId: `id-${i}`,
            },
            new Date(Date.UTC(2026, 0, i)),
          ),
        ),
      Promise.resolve(),
    );

    const list = await readRecents(dir);
    expect(list).toHaveLength(10);
    expect(list[0]?.folderId).toBe('id-12');
    expect(list[9]?.folderId).toBe('id-3');

    // Touching an existing folderId with a new path keeps one entry with the new path.
    const moved = await touchRecent(
      dir,
      {
        path: '/vaults/moved-5',
        name: 'Vault 5 Moved',
        folderId: 'id-5',
      },
      new Date(Date.UTC(2026, 1, 1)),
    );
    expect(moved).toHaveLength(10);
    expect(moved[0]).toEqual({
      path: '/vaults/moved-5',
      name: 'Vault 5 Moved',
      folderId: 'id-5',
      lastOpenedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(moved.filter((e) => e.folderId === 'id-5')).toHaveLength(1);

    // Touching an existing path with a new folderId keeps one entry with the new folderId.
    const replacedPath = await touchRecent(
      dir,
      {
        path: '/vaults/moved-5',
        name: 'Replaced At Path',
        folderId: 'id-new',
      },
      new Date(Date.UTC(2026, 1, 2)),
    );
    expect(
      replacedPath.filter((e) => e.path === '/vaults/moved-5'),
    ).toHaveLength(1);
    expect(replacedPath[0]?.folderId).toBe('id-new');
  });

  test('removeRecent and clearRecents update persisted recents', async () => {
    await touchRecent(
      dir,
      { path: '/a', name: 'A', folderId: 'fa' },
      new Date('2026-01-01T00:00:00.000Z'),
    );
    await touchRecent(
      dir,
      { path: '/b', name: 'B', folderId: 'fb' },
      new Date('2026-01-02T00:00:00.000Z'),
    );

    const afterRemove = await removeRecent(dir, '/a');
    expect(afterRemove.map((e) => e.path)).toEqual(['/b']);
    expect((await readRecents(dir)).map((e) => e.path)).toEqual(['/b']);

    await clearRecents(dir);
    expect(await readRecents(dir)).toEqual([]);
  });
});

describe('manifest and lock', () => {
  test('readManifest returns missing, invalid, and newerFormat appropriately', async () => {
    expect(await readManifest(dir)).toEqual({ kind: 'missing' });

    const manifestPath = join(dir, MANIFEST_FILE);
    await writeFile(manifestPath, '{', 'utf8');
    expect(await readManifest(dir)).toEqual({ kind: 'invalid' });

    await writeFile(
      manifestPath,
      JSON.stringify({ format: 1, folderId: 'only-one-field' }),
      'utf8',
    );
    expect(await readManifest(dir)).toEqual({ kind: 'invalid' });

    await writeFile(manifestPath, JSON.stringify({ format: 2 }), 'utf8');
    expect(await readManifest(dir)).toEqual({ kind: 'newerFormat' });

    await rm(manifestPath);
    await mkdir(manifestPath);
    expect(await readManifest(dir)).toEqual({ kind: 'invalid' });
  });

  test.skipIf(process.platform === 'win32')(
    'readManifest rethrows permission/IO errors instead of returning invalid',
    async () => {
      const manifestPath = join(dir, MANIFEST_FILE);
      await writeFile(manifestPath, '{}', 'utf8');
      await chmod(manifestPath, 0o000);
      try {
        await expect(readManifest(dir)).rejects.toMatchObject({
          code: 'EACCES',
        });
      } finally {
        await chmod(manifestPath, 0o644);
      }
    },
  );

  test('manifest round-trips', async () => {
    const manifest: Manifest = {
      format: 1,
      folderId: '11111111-1111-4111-8111-111111111111',
      revision: 3,
      schemaVersion: 1700000000000,
      appVersion: '1.0.0',
      publishedAt: '2026-01-01T00:00:00.000Z',
      publishedBy: {
        machineId: '22222222-2222-4222-8222-222222222222',
        machineName: 'macbook',
      },
      sha256: 'a'.repeat(64),
    };

    await writeManifest(dir, manifest);
    expect(await readManifest(dir)).toEqual({ kind: 'ok', manifest });
  });

  test('lock round-trips and removeLock only removes our own lock', async () => {
    expect(await readLock(dir)).toBeNull();

    const lock: Lock = {
      machineId: 'machine-1',
      machineName: 'mac-1',
      openedAt: '2026-01-01T00:00:00.000Z',
      heartbeatAt: '2026-01-01T00:05:00.000Z',
    };
    await writeLock(dir, lock);
    expect(await readLock(dir)).toEqual(lock);

    await removeLock(dir, 'machine-2');
    expect(await readLock(dir)).toEqual(lock);

    await removeLock(dir, 'machine-1');
    expect(await readLock(dir)).toBeNull();
  });

  test('isLockFresh boundary at 15 minutes', () => {
    const now = new Date('2026-01-01T00:30:00.000Z');
    const makeLock = (minutesAgo: number): Lock => ({
      machineId: 'm1',
      machineName: 'host',
      openedAt: '2026-01-01T00:00:00.000Z',
      heartbeatAt: new Date(now.getTime() - minutesAgo * 60_000).toISOString(),
    });

    expect(isLockFresh(makeLock(14), now)).toBe(true);
    expect(isLockFresh(makeLock(15), now)).toBe(false);
    expect(isLockFresh(makeLock(16), now)).toBe(false);
    expect(
      isLockFresh(
        {
          machineId: 'm1',
          machineName: 'host',
          openedAt: '2026-01-01T00:00:00.000Z',
          heartbeatAt: 'not-a-date',
        },
        now,
      ),
    ).toBe(false);
  });
});
