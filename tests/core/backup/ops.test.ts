import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { inspectBackup } from '@core/backup/inspect';
import type { HandlerContext } from '@core/context';
import { latestMigration } from '@core/folder/snapshot';
import { invoke, invokeTyped } from '@core/invoke';
import { createAccount } from '@core/services/accounts';
import { createTestDb } from '../../helpers/db';

let backupRoot: string;

beforeEach(() => {
  backupRoot = mkdtempSync(join(tmpdir(), 'mutum-backup-ops-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(backupRoot, { recursive: true, force: true });
});

function makeContext(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    backupDir: backupRoot,
    isDefaultBackupDir: true,
    folder: { id: 'folder-abc', name: 'Personal' },
    appVersion: '1.2.3',
    now: () => new Date(2026, 11, 9, 14, 30, 0),
    ...overrides,
  };
}

describe('backup contract operations', () => {
  test('backup.create writes a manual zip under <backupDir>/<folderId> and suffixes same-minute collisions', () => {
    const db = createTestDb();
    createAccount(db, {
      name: 'Checking',
      type: 'checking',
      initialBalanceMinor: 5000,
    });
    const ctx = makeContext();

    const first = invokeTyped(db, 'backup.create', {}, ctx);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('expected ok');

    const folderDir = join(backupRoot, ctx.folder.id);
    expect(first.data.path).toBe(
      join(folderDir, 'mutumcash-backup-2026-12-09-1430.zip'),
    );
    expect(first.data.sizeBytes).toBeGreaterThan(0);
    expect(existsSync(first.data.path)).toBe(true);

    const inspected = inspectBackup(first.data.path, {
      workDir: join(backupRoot, 'inspect-work'),
      appSchemaVersion: latestMigration('drizzle'),
    });
    expect(inspected.manifest.kind).toBe('manual');
    expect(inspected.manifest.folderId).toBe('folder-abc');
    expect(inspected.manifest.folderName).toBe('Personal');
    expect(inspected.manifest.appVersion).toBe('1.2.3');
    expect(inspected.counts.accounts).toBe(1);

    const second = invoke(db, 'backup.create', {}, ctx);
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error('expected ok');
    const secondData = second.data as { path: string };
    expect(basename(secondData.path)).toBe(
      'mutumcash-backup-2026-12-09-1430-2.zip',
    );
    expect(existsSync(secondData.path)).toBe(true);
    expect(readdirSync(folderDir).toSorted()).toEqual([
      'mutumcash-backup-2026-12-09-1430-2.zip',
      'mutumcash-backup-2026-12-09-1430.zip',
    ]);
  });

  test('backup.list returns backups newest first with folder dir metadata', () => {
    const db = createTestDb();
    let minute = 10;
    const ctx = makeContext({
      isDefaultBackupDir: false,
      now: () => new Date(2026, 11, 9, 14, minute, 0),
    });

    const empty = invokeTyped(db, 'backup.list', {}, ctx);
    expect(empty).toEqual({
      ok: true,
      data: {
        dir: join(backupRoot, ctx.folder.id),
        isDefaultDir: false,
        backups: [],
      },
    });

    const r1 = invokeTyped(db, 'backup.create', {}, ctx);
    minute = 15;
    const r2 = invokeTyped(db, 'backup.create', {}, ctx);
    expect(r1.ok && r2.ok).toBe(true);

    const listed = invokeTyped(db, 'backup.list', {}, ctx);
    expect(listed.ok).toBe(true);
    if (!listed.ok) throw new Error('expected ok');

    expect(listed.data.dir).toBe(join(backupRoot, ctx.folder.id));
    expect(listed.data.isDefaultDir).toBe(false);
    expect(listed.data.backups.map((b) => b.fileName)).toEqual([
      'mutumcash-backup-2026-12-09-1415.zip',
      'mutumcash-backup-2026-12-09-1410.zip',
    ]);
    expect(listed.data.backups[0]).toMatchObject({
      kind: 'manual',
      sizeBytes: expect.any(Number),
    });
  });

  test('backup.list and backup.create fail with errors.backupDirMissing when root is missing', () => {
    const db = createTestDb();
    const missingRoot = join(backupRoot, 'does-not-exist');
    const ctx = makeContext({ backupDir: missingRoot });

    const listRes = invoke(db, 'backup.list', {}, ctx);
    expect(listRes).toMatchObject({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        key: 'errors.backupDirMissing',
        params: { dir: missingRoot },
      },
    });

    const createRes = invoke(db, 'backup.create', {}, ctx);
    expect(createRes).toMatchObject({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        key: 'errors.backupDirMissing',
        params: { dir: missingRoot },
      },
    });
  });

  test('backup.create and backup.list without ctx fail with INTERNAL', () => {
    const db = createTestDb();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(invoke(db, 'backup.create', {})).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL', key: 'errors.unexpected' },
    });
    expect(invoke(db, 'backup.list', {})).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL', key: 'errors.unexpected' },
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
