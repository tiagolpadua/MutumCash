import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  runAutoBackupOnce,
  startAutoBackup,
  type AutoBackupResult,
  type AutoBackupTarget,
} from '@core/backup/auto';
import { listBackups } from '@core/backup/folder';
import { backupFileName } from '@core/backup/names';
import type { Db } from '@core/db/client';
import { AppError } from '@shared/errors';
import { createEmptyDb, createTestDb } from '../../helpers/db';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

let root: string;
let backupRoot: string;
const openDbs: Db[] = [];
const activeStops: Array<() => void> = [];

function trackDb(db: Db): Db {
  openDbs.push(db);
  return db;
}

function makeTarget(db: Db, folderId = 'f1'): AutoBackupTarget {
  return {
    db,
    backupDir: backupRoot,
    folder: { id: folderId, name: 'Finanças' },
  };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(new Date(2026, 11, 8, 12, 0, 0, 0));
  root = mkdtempSync(join(tmpdir(), 'mc-auto-backup-'));
  backupRoot = join(root, 'backups');
  mkdirSync(backupRoot);
});

afterEach(() => {
  while (activeStops.length > 0) {
    activeStops.pop()?.();
  }
  vi.useRealTimers();
  while (openDbs.length > 0) {
    try {
      openDbs.pop()?.$client.close();
    } catch {
      // ignore already closed handles
    }
  }
  rmSync(root, { recursive: true, force: true });
});

describe('runAutoBackupOnce', () => {
  test('returns null and writes nothing when folder database is not onboarded', () => {
    const db = trackDb(createEmptyDb());
    const result = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => new Date(),
    });

    expect(result).toBeNull();
    expect(readdirSync(backupRoot)).toEqual([]);
  });

  test('creates an auto backup in the per-folder directory when backup root is empty', () => {
    const db = trackDb(createTestDb());
    const at = new Date();
    const result = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => at,
    });

    const expectedFile = backupFileName('auto', at);
    const expectedPath = join(backupRoot, 'f1', expectedFile);

    expect(result).toEqual({
      ok: true,
      path: expectedPath,
      at: at.toISOString(),
    });
    expect(existsSync(expectedPath)).toBe(true);
    expect(listBackups(backupRoot, 'f1')).toHaveLength(1);
  });

  test('respects 24h interval and treats future-dated auto backups as stale', () => {
    const db = trackDb(createTestDb());
    const f1Dir = join(backupRoot, 'f1');
    mkdirSync(f1Dir);

    const now = new Date(2026, 11, 8, 12, 0, 0, 0);

    // 23 hours old -> not due
    const twentyThreeHoursAgo = new Date(now.getTime() - 23 * HOUR_MS);
    writeFileSync(
      join(f1Dir, backupFileName('auto', twentyThreeHoursAgo)),
      'existing',
    );

    expect(
      runAutoBackupOnce(makeTarget(db), {
        appVersion: '1.0.0',
        now: () => now,
      }),
    ).toBeNull();
    expect(readdirSync(f1Dir)).toHaveLength(1);

    // 25 hours old -> due
    const twentyFiveHoursLater = new Date(
      twentyThreeHoursAgo.getTime() + 25 * HOUR_MS,
    );
    const dueResult = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => twentyFiveHoursLater,
    });
    expect(dueResult).toEqual({
      ok: true,
      path: join(f1Dir, backupFileName('auto', twentyFiveHoursLater)),
      at: twentyFiveHoursLater.toISOString(),
    });
    expect(readdirSync(f1Dir)).toHaveLength(2);

    // Exactly 24 hours old -> due
    const exactlyTwentyFourHoursLater = new Date(
      twentyFiveHoursLater.getTime() + DAY_MS,
    );
    const exactResult = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => exactlyTwentyFourHoursLater,
    });
    expect(exactResult).toEqual({
      ok: true,
      path: join(f1Dir, backupFileName('auto', exactlyTwentyFourHoursLater)),
      at: exactlyTwentyFourHoursLater.toISOString(),
    });

    // Dated 2 days in the future relative to check time -> stale -> new backup created
    const futureAt = new Date(
      exactlyTwentyFourHoursLater.getTime() + 2 * DAY_MS,
    );
    writeFileSync(join(f1Dir, backupFileName('auto', futureAt)), 'future');

    const checkAt = new Date(
      exactlyTwentyFourHoursLater.getTime() + 25 * HOUR_MS,
    );
    const afterFutureResult = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => checkAt,
    });
    expect(afterFutureResult).toEqual({
      ok: true,
      path: join(f1Dir, backupFileName('auto', checkAt)),
      at: checkAt.toISOString(),
    });
    expect(existsSync(join(f1Dir, backupFileName('auto', checkAt)))).toBe(true);

    // The future file must not make the next hourly tick due again.
    const nextTick = new Date(checkAt.getTime() + HOUR_MS);
    expect(
      runAutoBackupOnce(makeTarget(db), {
        appVersion: '1.0.0',
        now: () => nextTick,
      }),
    ).toBeNull();
    expect(existsSync(join(f1Dir, backupFileName('auto', nextTick)))).toBe(
      false,
    );
  });

  test('ignores recent manual and pre-restore backups when checking 24h auto interval', () => {
    const db = trackDb(createTestDb());
    const f1Dir = join(backupRoot, 'f1');
    mkdirSync(f1Dir);
    const now = new Date();
    writeFileSync(join(f1Dir, backupFileName('manual', now)), 'manual');
    writeFileSync(
      join(f1Dir, backupFileName('pre-restore', now)),
      'pre-restore',
    );

    const result = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => now,
    });

    expect(result).toEqual({
      ok: true,
      path: join(f1Dir, backupFileName('auto', now)),
      at: now.toISOString(),
    });
  });

  test('keeps only the newest 10 auto backups after creating a new one', () => {
    const db = trackDb(createTestDb());
    const f1Dir = join(backupRoot, 'f1');
    mkdirSync(f1Dir);

    const existing: string[] = [];
    for (let i = 10; i >= 1; i--) {
      const at = new Date(Date.now() - i * DAY_MS - HOUR_MS);
      const name = backupFileName('auto', at);
      existing.push(name);
      writeFileSync(join(f1Dir, name), `old-${i}`);
    }
    const manualName = backupFileName(
      'manual',
      new Date(Date.now() - 20 * DAY_MS),
    );
    writeFileSync(join(f1Dir, manualName), 'manual');

    const now = new Date();
    const result = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => now,
    });

    expect(result).toEqual({
      ok: true,
      path: join(f1Dir, backupFileName('auto', now)),
      at: now.toISOString(),
    });

    const autos = listBackups(backupRoot, 'f1').filter(
      (e) => e.kind === 'auto',
    );
    expect(autos).toHaveLength(10);
    expect(existsSync(join(f1Dir, existing[0]!))).toBe(false);
    expect(existsSync(join(f1Dir, existing[1]!))).toBe(true);
    expect(existsSync(join(f1Dir, manualName))).toBe(true);
  });

  test('ignores recent auto backups belonging to another folder', () => {
    const db = trackDb(createTestDb());
    const f2Dir = join(backupRoot, 'f2');
    mkdirSync(f2Dir);
    const now = new Date();
    writeFileSync(join(f2Dir, backupFileName('auto', now)), 'f2-auto');

    const result = runAutoBackupOnce(makeTarget(db, 'f1'), {
      appVersion: '1.0.0',
      now: () => now,
    });

    expect(result).toEqual({
      ok: true,
      path: join(backupRoot, 'f1', backupFileName('auto', now)),
      at: now.toISOString(),
    });
  });

  test('returns errors.backupDirMissing when backup root does not exist', () => {
    const db = trackDb(createTestDb());
    const missingDir = join(root, 'missing-root');
    const now = new Date();

    const result = runAutoBackupOnce(
      {
        db,
        backupDir: missingDir,
        folder: { id: 'f1', name: 'Finanças' },
      },
      {
        appVersion: '1.0.0',
        now: () => now,
      },
    );

    expect(result).toEqual({
      ok: false,
      key: 'errors.backupDirMissing',
      params: { dir: missingDir },
      at: now.toISOString(),
    });
  });

  test('returns errors.unexpected when an unexpected non-AppError is thrown inside runAutoBackupOnce', () => {
    const db = createTestDb();
    db.$client.close();
    const now = new Date();

    const result = runAutoBackupOnce(makeTarget(db), {
      appVersion: '1.0.0',
      now: () => now,
    });

    expect(result).toEqual({
      ok: false,
      key: 'errors.unexpected',
      params: {},
      at: now.toISOString(),
    });
  });
});

describe('startAutoBackup', () => {
  test('catches plain Error from getTarget as errors.unexpected and keeps timer running', () => {
    const results: AutoBackupResult[] = [];
    const handle = startAutoBackup({
      getTarget: () => {
        throw new Error('boom');
      },
      appVersion: '1.0.0',
      now: () => new Date(),
      onResult: (r) => results.push(r),
    });
    activeStops.push(handle.stop);

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      ok: false,
      key: 'errors.unexpected',
      params: {},
      at: new Date().toISOString(),
    });

    vi.advanceTimersByTime(HOUR_MS);
    expect(results).toHaveLength(2);
    expect(results[1]).toEqual({
      ok: false,
      key: 'errors.unexpected',
      params: {},
      at: new Date().toISOString(),
    });
  });

  test('preserves AppError key and params when getTarget throws AppError', () => {
    const results: AutoBackupResult[] = [];
    const handle = startAutoBackup({
      getTarget: () => {
        throw new AppError('NOT_FOUND', 'errors.backupDirMissing', {
          dir: '/missing',
        });
      },
      appVersion: '1.0.0',
      now: () => new Date(),
      onResult: (r) => results.push(r),
    });
    activeStops.push(handle.stop);

    expect(results).toEqual([
      {
        ok: false,
        key: 'errors.backupDirMissing',
        params: { dir: '/missing' },
        at: new Date().toISOString(),
      },
    ]);
  });

  test('skips ticks when getTarget returns null and runs immediately on checkNow', () => {
    const db = trackDb(createTestDb());
    let target: AutoBackupTarget | null = null;
    const results: AutoBackupResult[] = [];

    const handle = startAutoBackup({
      getTarget: () => target,
      appVersion: '1.0.0',
      now: () => new Date(),
      onResult: (r) => results.push(r),
    });
    activeStops.push(handle.stop);

    expect(results).toEqual([]);

    vi.advanceTimersByTime(HOUR_MS);
    expect(results).toEqual([]);

    target = makeTarget(db);
    handle.checkNow();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: true });

    // Advancing 23h total -> still only 1 backup
    vi.advanceTimersByTime(23 * HOUR_MS);
    expect(results).toHaveLength(1);

    // 24th hour -> second backup runs automatically
    vi.advanceTimersByTime(HOUR_MS);
    expect(results).toHaveLength(2);
    expect(results[1]).toMatchObject({ ok: true });
  });

  test('supports custom intervalMs and idempotent stop', () => {
    const results: AutoBackupResult[] = [];
    const getTarget = vi.fn<() => AutoBackupTarget | null>(() => {
      throw new Error('tick');
    });

    const handle = startAutoBackup({
      getTarget,
      appVersion: '1.0.0',
      now: () => new Date(),
      intervalMs: 1_000,
      onResult: (r) => results.push(r),
    });
    activeStops.push(handle.stop);

    expect(results).toHaveLength(1);
    vi.advanceTimersByTime(2_500);
    expect(results).toHaveLength(3);

    handle.stop();
    handle.stop();
    vi.advanceTimersByTime(5_000);
    handle.checkNow();

    expect(results).toHaveLength(3);
  });

  test('stop prevents further scheduled ticks and checkNow calls', () => {
    const results: AutoBackupResult[] = [];
    const getTarget = vi.fn<() => AutoBackupTarget | null>(() => null);

    const handle = startAutoBackup({
      getTarget,
      appVersion: '1.0.0',
      now: () => new Date(),
      onResult: (r) => results.push(r),
    });
    activeStops.push(handle.stop);

    expect(getTarget).toHaveBeenCalledTimes(1);

    handle.stop();
    vi.advanceTimersByTime(5 * HOUR_MS);
    handle.checkNow();

    expect(getTarget).toHaveBeenCalledTimes(1);
    expect(results).toEqual([]);
  });
});
