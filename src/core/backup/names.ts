import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { BackupKind } from '@shared/schemas/backup';

const PREFIX_BY_KIND: Record<BackupKind, string> = {
  manual: 'backup',
  auto: 'auto',
  'pre-restore': 'pre-restore',
};

const KIND_BY_PREFIX: Record<string, BackupKind> = {
  backup: 'manual',
  auto: 'auto',
  'pre-restore': 'pre-restore',
};

const BACKUP_NAME_RE =
  /^mutumcash-(backup|auto|pre-restore)-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(?:-(\d+))?\.zip$/;

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** Format a local-time backup archive filename for `kind` and `at`. */
export function backupFileName(kind: BackupKind, at: Date): string {
  const prefix = PREFIX_BY_KIND[kind];
  const date = `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}`;
  return `mutumcash-${prefix}-${date}-${time}.zip`;
}

/**
 * Parse a backup filename into its kind and local creation timestamp,
 * returning `null` for unrelated or invalid filenames.
 */
export function parseBackupFileName(
  name: string,
): { kind: BackupKind; createdAt: Date } | null {
  const match = BACKUP_NAME_RE.exec(name);
  if (!match) return null;

  const kind = KIND_BY_PREFIX[match[1]!];
  if (!kind) return null;

  const year = Number(match[2]);
  const month = Number(match[3]);
  const day = Number(match[4]);
  const hour = Number(match[5]);
  const minute = Number(match[6]);

  if (month < 1 || month > 12 || hour > 23 || minute > 59) return null;

  const createdAt = new Date(year, month - 1, day, hour, minute);
  if (
    createdAt.getFullYear() !== year ||
    createdAt.getMonth() !== month - 1 ||
    createdAt.getDate() !== day ||
    createdAt.getHours() !== hour ||
    createdAt.getMinutes() !== minute
  ) {
    return null;
  }

  return { kind, createdAt };
}

/**
 * Return the first unused path in `dir` for `fileName`, appending `-2`, `-3`, …
 * before the extension when collisions occur.
 */
export function uniqueBackupPath(dir: string, fileName: string): string {
  const first = join(dir, fileName);
  if (!existsSync(first)) return first;

  const ext = extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  for (let n = 2; ; n++) {
    const candidate = join(dir, `${stem}-${n}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
}
