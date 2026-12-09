import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { strFromU8, unzipSync } from 'fflate';
import { AppError } from '@shared/errors';
import {
  BACKUP_FORMAT_VERSION,
  backupManifestSchema,
  type BackupManifest,
} from '@shared/schemas/backup';
import { dbSchemaVersion } from '../folder/snapshot';

export const MAX_DB_ENTRY_BYTES = 2 * 1024 ** 3;
export const MAX_MANIFEST_BYTES = 64 * 1024;

export interface BackupInspection {
  manifest: BackupManifest;
  extractedDbPath: string;
  counts: {
    accounts: number;
    transactions: number;
  };
}

export interface InspectBackupOptions {
  workDir: string;
  appSchemaVersion: number;
}

function unzipBackupEntries(zipPath: string): {
  manifestBytes: Uint8Array;
  dbBytes: Uint8Array;
} {
  let zipBytes: Uint8Array;
  try {
    zipBytes = readFileSync(zipPath);
  } catch {
    throw new AppError('VALIDATION', 'errors.backupInvalid');
  }

  const seen = new Set<string>();
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes, {
      filter(file) {
        if (seen.has(file.name)) {
          throw new AppError('VALIDATION', 'errors.backupInvalid');
        }
        seen.add(file.name);

        if (file.name === 'manifest.json') {
          if (file.originalSize > MAX_MANIFEST_BYTES) {
            throw new AppError('VALIDATION', 'errors.backupInvalid');
          }
          return true;
        }
        if (file.name === 'mutumcash.db') {
          if (file.originalSize > MAX_DB_ENTRY_BYTES) {
            throw new AppError('VALIDATION', 'errors.backupInvalid');
          }
          return true;
        }
        throw new AppError('VALIDATION', 'errors.backupInvalid');
      },
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('VALIDATION', 'errors.backupInvalid');
  }

  const manifestBytes = entries['manifest.json'];
  const dbBytes = entries['mutumcash.db'];
  if (
    !manifestBytes ||
    !dbBytes ||
    manifestBytes.byteLength > MAX_MANIFEST_BYTES ||
    dbBytes.byteLength > MAX_DB_ENTRY_BYTES
  ) {
    throw new AppError('VALIDATION', 'errors.backupInvalid');
  }

  return { manifestBytes, dbBytes };
}

function parseManifest(manifestBytes: Uint8Array): BackupManifest {
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new AppError('VALIDATION', 'errors.backupInvalid');
  }

  if (
    typeof rawManifest === 'object' &&
    rawManifest !== null &&
    'format' in rawManifest &&
    rawManifest.format === 'mutumcash-backup' &&
    'formatVersion' in rawManifest &&
    typeof rawManifest.formatVersion === 'number' &&
    Number.isInteger(rawManifest.formatVersion) &&
    rawManifest.formatVersion > BACKUP_FORMAT_VERSION
  ) {
    throw new AppError('CONFLICT', 'errors.backupNewerFormat');
  }

  const parsed = backupManifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    throw new AppError('VALIDATION', 'errors.backupInvalid');
  }

  return parsed.data;
}

function validateAndCountDb(extractedDbPath: string): {
  accounts: number;
  transactions: number;
} {
  const sqlite = new Database(extractedDbPath, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    const integrity = sqlite.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new AppError('VALIDATION', 'errors.backupInvalid');
    }

    const tables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('__drizzle_migrations', 'accounts', 'transactions')",
      )
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((t) => t.name));
    if (
      !tableNames.has('__drizzle_migrations') ||
      !tableNames.has('accounts') ||
      !tableNames.has('transactions')
    ) {
      throw new AppError('VALIDATION', 'errors.backupInvalid');
    }

    const accountsRow = sqlite
      .prepare('SELECT COUNT(*) AS count FROM accounts')
      .get() as { count: number };
    const transactionsRow = sqlite
      .prepare('SELECT COUNT(*) AS count FROM transactions')
      .get() as { count: number };

    return {
      accounts: accountsRow.count,
      transactions: transactionsRow.count,
    };
  } finally {
    sqlite.close();
  }
}

/**
 * Validate a backup archive, extract `mutumcash.db` into `workDir`, verify
 * SQLite integrity and schema compatibility, and return row counts.
 */
export function inspectBackup(
  zipPath: string,
  opts: InspectBackupOptions,
): BackupInspection {
  const { manifestBytes, dbBytes } = unzipBackupEntries(zipPath);
  const manifest = parseManifest(manifestBytes);

  mkdirSync(opts.workDir, { recursive: true });
  const extractedDbPath = join(opts.workDir, 'mutumcash.db');
  writeFileSync(extractedDbPath, dbBytes);

  try {
    const counts = validateAndCountDb(extractedDbPath);
    const schemaVersion = dbSchemaVersion(extractedDbPath);
    if (schemaVersion > opts.appSchemaVersion) {
      throw new AppError('CONFLICT', 'errors.backupNewerSchema');
    }

    return {
      manifest,
      extractedDbPath,
      counts,
    };
  } catch (err) {
    try {
      rmSync(extractedDbPath, { force: true });
    } catch {
      // best-effort cleanup
    }
    if (err instanceof AppError) throw err;
    throw new AppError('VALIDATION', 'errors.backupInvalid');
  }
}
