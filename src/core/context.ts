import type { BackupFolderRef } from './backup/create';

export interface HandlerContext {
  backupDir: string;
  isDefaultBackupDir: boolean;
  folder: BackupFolderRef;
  appVersion: string;
  now: () => Date;
}
