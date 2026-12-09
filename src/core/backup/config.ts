import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { validateBackupDir } from './folder';

export interface BackupConfig {
  backupDir: string | null;
  autoBackup: boolean;
}

const DEFAULT_CONFIG: BackupConfig = {
  backupDir: null,
  autoBackup: true,
};

const backupConfigSchema = z.object({
  backupDir: z.string().min(1).nullable(),
  autoBackup: z.boolean(),
});

/**
 * Read per-install backup preferences from `file`, returning defaults when
 * the file is missing, unreadable, or corrupt.
 */
export function readBackupConfig(file: string): BackupConfig {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return { ...DEFAULT_CONFIG };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_CONFIG };
  }

  const result = backupConfigSchema.safeParse(parsed);
  return result.success ? result.data : { ...DEFAULT_CONFIG };
}

/**
 * Validate `cfg.backupDir` when non-null and atomically persist `cfg` to `file`
 * via a temporary file and rename.
 */
export function writeBackupConfig(file: string, cfg: BackupConfig): void {
  if (cfg.backupDir !== null) {
    validateBackupDir(cfg.backupDir);
  }
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(cfg, null, 2));
    renameSync(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Ignore cleanup errors when propagating the original failure.
    }
    throw err;
  }
}
