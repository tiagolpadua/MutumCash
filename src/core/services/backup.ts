import type { OpParsed } from '@shared/api';
import type { BackupList, BackupResult } from '@shared/schemas/backup';
import { createBackup } from '../backup/create';
import {
  ensureFolderBackupDir,
  folderBackupDir,
  listBackups,
} from '../backup/folder';
import { backupFileName, uniqueBackupPath } from '../backup/names';
import type { HandlerContext } from '../context';
import type { Db } from '../db/client';

function requireContext(ctx: HandlerContext | undefined): HandlerContext {
  if (!ctx) {
    throw new Error('HandlerContext is required for backup operations');
  }
  return ctx;
}

export function createBackupOp(
  db: Db,
  _input: OpParsed<'backup.create'>,
  ctx: HandlerContext | undefined,
): BackupResult {
  const c = requireContext(ctx);
  const now = c.now();
  const dir = ensureFolderBackupDir(c.backupDir, c.folder.id);
  const outPath = uniqueBackupPath(dir, backupFileName('manual', now));
  return createBackup(db, {
    outPath,
    kind: 'manual',
    appVersion: c.appVersion,
    folder: c.folder,
    now,
  });
}

export function listBackupsOp(
  _db: Db,
  _input: OpParsed<'backup.list'>,
  ctx: HandlerContext | undefined,
): BackupList {
  const c = requireContext(ctx);
  return {
    dir: folderBackupDir(c.backupDir, c.folder.id),
    isDefaultDir: c.isDefaultBackupDir,
    backups: listBackups(c.backupDir, c.folder.id),
  };
}
