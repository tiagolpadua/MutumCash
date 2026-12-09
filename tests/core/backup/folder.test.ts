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
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readBackupConfig, writeBackupConfig } from '@core/backup/config';
import {
  ensureFolderBackupDir,
  folderBackupDir,
  listBackups,
  rotateBackups,
  validateBackupDir,
} from '@core/backup/folder';
import {
  backupFileName,
  parseBackupFileName,
  uniqueBackupPath,
} from '@core/backup/names';
import type { AppError } from '@shared/errors';
import {
  BACKUP_FORMAT_VERSION,
  backupManifestSchema,
} from '@shared/schemas/backup';

function thrown(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error('did not throw');
}

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mc-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('backup schemas', () => {
  test('validates manifest schema and exposes format version 1', () => {
    expect(BACKUP_FORMAT_VERSION).toBe(1);
    const parsed = backupManifestSchema.parse({
      format: 'mutumcash-backup',
      formatVersion: 1,
      appVersion: '1.0.0',
      schemaVersion: 1765200000000,
      createdAt: '2026-12-08T14:30:00.000Z',
      kind: 'manual',
      folderId: 'f1',
      folderName: 'Finanças',
    });
    expect(parsed.kind).toBe('manual');
    expect(
      backupManifestSchema.safeParse({
        format: 'other',
        formatVersion: 1,
        appVersion: '1.0.0',
        schemaVersion: 0,
        createdAt: '2026-12-08T14:30:00.000Z',
        kind: 'manual',
        folderId: 'f1',
        folderName: 'Finanças',
      }).success,
    ).toBe(false);
  });
});

describe('backup names', () => {
  test('formats file names by kind in local time', () => {
    const at = new Date(2026, 11, 8, 9, 5);
    expect(backupFileName('auto', at)).toBe(
      'mutumcash-auto-2026-12-08-0905.zip',
    );
    expect(backupFileName('manual', at)).toBe(
      'mutumcash-backup-2026-12-08-0905.zip',
    );
    expect(backupFileName('pre-restore', at)).toBe(
      'mutumcash-pre-restore-2026-12-08-0905.zip',
    );
  });

  test('parses valid backup file names including collision suffixes and rejects invalid ones', () => {
    expect(
      parseBackupFileName('mutumcash-pre-restore-2026-12-08-0905-2.zip'),
    ).toEqual({
      kind: 'pre-restore',
      createdAt: new Date(2026, 11, 8, 9, 5),
    });
    expect(parseBackupFileName('mutumcash-backup-2026-01-15-2359.zip')).toEqual(
      {
        kind: 'manual',
        createdAt: new Date(2026, 0, 15, 23, 59),
      },
    );
    expect(parseBackupFileName('mutumcash-auto-2026-02-28-0000.zip')).toEqual({
      kind: 'auto',
      createdAt: new Date(2026, 1, 28, 0, 0),
    });
    expect(parseBackupFileName('notes.zip')).toBeNull();
    expect(
      parseBackupFileName('mutumcash-auto-2026-13-08-0905.zip'),
    ).toBeNull();
    expect(
      parseBackupFileName('mutumcash-auto-2026-02-30-0905.zip'),
    ).toBeNull();
    expect(
      parseBackupFileName('mutumcash-auto-2026-12-08-2500.zip'),
    ).toBeNull();
  });

  test('uniqueBackupPath returns first free candidate with -2, -3 suffixes', () => {
    expect(uniqueBackupPath(root, 'a.zip')).toBe(join(root, 'a.zip'));
    writeFileSync(join(root, 'a.zip'), '');
    expect(uniqueBackupPath(root, 'a.zip')).toBe(join(root, 'a-2.zip'));
    writeFileSync(join(root, 'a-2.zip'), '');
    expect(uniqueBackupPath(root, 'a.zip')).toBe(join(root, 'a-3.zip'));
  });
});

describe('per-folder listing and rotation', () => {
  test('folderBackupDir and ensureFolderBackupDir create subfolder or fail on missing root', () => {
    expect(folderBackupDir(root, 'f1')).toBe(join(root, 'f1'));
    const sub = ensureFolderBackupDir(root, 'f1');
    expect(sub).toBe(join(root, 'f1'));
    expect(existsSync(sub)).toBe(true);

    const missing = join(root, 'missing-root');
    const err = thrown(() => ensureFolderBackupDir(missing, 'f1'));
    expect(err.code).toBe('NOT_FOUND');
    expect(err.key).toBe('errors.backupDirMissing');
    expect(err.params).toEqual({ dir: missing });
  });

  test('listBackups returns entries for folder newest first, ignoring unrelated files and other folders', () => {
    const f1 = join(root, 'f1');
    const f2 = join(root, 'f2');
    mkdirSync(f1);
    mkdirSync(f2);

    const oldest = 'mutumcash-backup-2026-12-01-0800.zip';
    const middle = 'mutumcash-pre-restore-2026-12-05-1030.zip';
    const newest = 'mutumcash-auto-2026-12-08-0905.zip';

    writeFileSync(join(f1, oldest), '12345');
    writeFileSync(join(f1, middle), '1234567');
    writeFileSync(join(f1, newest), '123');
    writeFileSync(join(f1, 'notes.txt'), 'ignore');
    writeFileSync(join(f2, 'mutumcash-auto-2026-12-09-0905.zip'), 'other');

    const entries = listBackups(root, 'f1');
    expect(entries).toEqual([
      {
        fileName: newest,
        path: join(f1, newest),
        kind: 'auto',
        createdAt: new Date(2026, 11, 8, 9, 5).toISOString(),
        sizeBytes: 3,
      },
      {
        fileName: middle,
        path: join(f1, middle),
        kind: 'pre-restore',
        createdAt: new Date(2026, 11, 5, 10, 30).toISOString(),
        sizeBytes: 7,
      },
      {
        fileName: oldest,
        path: join(f1, oldest),
        kind: 'manual',
        createdAt: new Date(2026, 11, 1, 8, 0).toISOString(),
        sizeBytes: 5,
      },
    ]);

    expect(listBackups(root, 'none')).toEqual([]);

    const missing = join(root, 'missing-root');
    const err = thrown(() => listBackups(missing, 'f1'));
    expect(err.code).toBe('NOT_FOUND');
    expect(err.key).toBe('errors.backupDirMissing');
    expect(err.params).toEqual({ dir: missing });
  });

  test('rotateBackups deletes only the oldest auto backups beyond keepAuto and leaves other kinds and folders alone', () => {
    const f1 = join(root, 'f1');
    const f2 = join(root, 'f2');
    mkdirSync(f1);
    mkdirSync(f2);

    const autos: string[] = [];
    for (let day = 1; day <= 12; day++) {
      const name = backupFileName('auto', new Date(2026, 11, day, 9, 0));
      autos.push(name);
      writeFileSync(join(f1, name), 'auto');
    }
    for (let day = 1; day <= 7; day++) {
      writeFileSync(
        join(f1, backupFileName('pre-restore', new Date(2026, 10, day, 9, 0))),
        'pre',
      );
    }
    for (let day = 1; day <= 2; day++) {
      writeFileSync(
        join(f1, backupFileName('manual', new Date(2026, 9, day, 9, 0))),
        'manual',
      );
    }
    writeFileSync(join(f1, 'other.zip'), 'other');
    const f2Auto = backupFileName('auto', new Date(2026, 0, 1, 9, 0));
    writeFileSync(join(f2, f2Auto), 'f2');

    const deleted = rotateBackups(f1);
    expect(deleted).toEqual([join(f1, autos[1]!), join(f1, autos[0]!)]);

    const remainingF1 = readdirSync(f1);
    expect(remainingF1).toHaveLength(10 + 7 + 2 + 1);
    expect(existsSync(join(f1, autos[0]!))).toBe(false);
    expect(existsSync(join(f1, autos[1]!))).toBe(false);
    expect(existsSync(join(f1, autos[2]!))).toBe(true);
    expect(existsSync(join(f1, 'other.zip'))).toBe(true);
    expect(existsSync(join(f2, f2Auto))).toBe(true);
  });

  test('validateBackupDir accepts writable absolute dir and rejects relative, file, or missing paths', () => {
    expect(() => validateBackupDir(root)).not.toThrow();

    const relErr = thrown(() => validateBackupDir('relative/path'));
    expect(relErr.code).toBe('VALIDATION');
    expect(relErr.key).toBe('errors.backupDirInvalid');
    expect(relErr.params).toEqual({ dir: 'relative/path' });

    const filePath = join(root, 'file.txt');
    writeFileSync(filePath, 'x');
    const fileErr = thrown(() => validateBackupDir(filePath));
    expect(fileErr.code).toBe('VALIDATION');
    expect(fileErr.key).toBe('errors.backupDirInvalid');

    const missingPath = join(root, 'does-not-exist');
    const missingErr = thrown(() => validateBackupDir(missingPath));
    expect(missingErr.code).toBe('VALIDATION');
    expect(missingErr.key).toBe('errors.backupDirInvalid');
  });
});

describe('per-install backup config', () => {
  test('readBackupConfig returns defaults when missing or corrupt', () => {
    const cfgFile = join(root, 'backup-config.json');
    expect(readBackupConfig(cfgFile)).toEqual({
      backupDir: null,
      autoBackup: true,
    });

    writeFileSync(cfgFile, '{');
    expect(readBackupConfig(cfgFile)).toEqual({
      backupDir: null,
      autoBackup: true,
    });

    writeFileSync(
      cfgFile,
      JSON.stringify({ backupDir: 123, autoBackup: true }),
    );
    expect(readBackupConfig(cfgFile)).toEqual({
      backupDir: null,
      autoBackup: true,
    });
  });

  test('writeBackupConfig round-trips, accepts null, and refuses invalid backupDir', () => {
    const cfgFile = join(root, 'nested', 'backup-config.json');
    const customDir = mkdtempSync(join(tmpdir(), 'mc-dest-'));
    try {
      writeBackupConfig(cfgFile, { backupDir: customDir, autoBackup: false });
      expect(readBackupConfig(cfgFile)).toEqual({
        backupDir: customDir,
        autoBackup: false,
      });

      writeBackupConfig(cfgFile, { backupDir: null, autoBackup: true });
      expect(readBackupConfig(cfgFile)).toEqual({
        backupDir: null,
        autoBackup: true,
      });

      const err = thrown(() =>
        writeBackupConfig(cfgFile, {
          backupDir: join(root, 'missing-dir'),
          autoBackup: true,
        }),
      );
      expect(err.code).toBe('VALIDATION');
      expect(err.key).toBe('errors.backupDirInvalid');
    } finally {
      rmSync(customDir, { recursive: true, force: true });
    }
  });
});
