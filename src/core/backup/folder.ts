import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { AppError } from '@shared/errors';
import type { BackupEntry } from '@shared/schemas/backup';
import { parseBackupFileName } from './names';

const SUFFIX_RE = /-\d{4}-\d{2}-\d{2}-\d{4}(?:-(\d+))?\.zip$/;

function collisionIndex(fileName: string): number {
  const match = SUFFIX_RE.exec(fileName);
  return match?.[1] ? Number(match[1]) : 1;
}

function assertBackupDirExists(backupDir: string): void {
  let isDir = false;
  try {
    isDir = statSync(backupDir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    throw new AppError('NOT_FOUND', 'errors.backupDirMissing', {
      dir: backupDir,
    });
  }
}

function readBackupEntries(dir: string): BackupEntry[] {
  const entries: BackupEntry[] = [];
  for (const fileName of readdirSync(dir)) {
    const parsed = parseBackupFileName(fileName);
    if (!parsed) continue;
    const fullPath = join(dir, fileName);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    entries.push({
      fileName,
      path: fullPath,
      kind: parsed.kind,
      createdAt: parsed.createdAt.toISOString(),
      sizeBytes: stat.size,
    });
  }

  entries.sort((a, b) => {
    const timeDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (timeDiff !== 0) return timeDiff;
    const suffixDiff = collisionIndex(b.fileName) - collisionIndex(a.fileName);
    if (suffixDiff !== 0) return suffixDiff;
    return b.fileName.localeCompare(a.fileName);
  });

  return entries;
}

/** Return the per-folder backup directory path under `backupDir`. */
export function folderBackupDir(backupDir: string, folderId: string): string {
  return join(backupDir, folderId);
}

/**
 * Ensure `<backupDir>/<folderId>` exists and return its path, throwing
 * `errors.backupDirMissing` when `backupDir` itself is unavailable.
 */
export function ensureFolderBackupDir(
  backupDir: string,
  folderId: string,
): string {
  assertBackupDirExists(backupDir);
  const sub = folderBackupDir(backupDir, folderId);
  mkdirSync(sub, { recursive: true });
  return sub;
}

/**
 * List backup archives for `folderId` under `backupDir`, newest first.
 * Throws `errors.backupDirMissing` when `backupDir` is missing; returns `[]`
 * when the `<folderId>` subfolder does not exist yet.
 */
export function listBackups(
  backupDir: string,
  folderId: string,
): BackupEntry[] {
  assertBackupDirExists(backupDir);
  const sub = folderBackupDir(backupDir, folderId);
  if (!existsSync(sub)) return [];
  return readBackupEntries(sub);
}

/**
 * Delete the oldest `auto` backups in one `<folderId>` folder beyond
 * `keepAuto`, leaving `pre-restore`, `manual`, and unrelated files untouched.
 */
export function rotateBackups(dir: string, keepAuto = 10): string[] {
  if (!existsSync(dir)) return [];
  const autos = readBackupEntries(dir).filter((entry) => entry.kind === 'auto');
  const toDelete = autos.slice(Math.max(0, keepAuto));
  const deleted: string[] = [];
  for (const entry of toDelete) {
    unlinkSync(entry.path);
    deleted.push(entry.path);
  }
  return deleted;
}

/**
 * Verify that `dir` is an absolute path to an existing, writable directory.
 * Throws `AppError('VALIDATION', 'errors.backupDirInvalid', { dir })` otherwise.
 */
export function validateBackupDir(dir: string): void {
  if (!isAbsolute(dir)) {
    throw new AppError('VALIDATION', 'errors.backupDirInvalid', { dir });
  }
  try {
    if (!statSync(dir).isDirectory()) {
      throw new AppError('VALIDATION', 'errors.backupDirInvalid', { dir });
    }
    accessSync(dir, constants.W_OK);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('VALIDATION', 'errors.backupDirInvalid', { dir });
  }
}
