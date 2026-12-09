import { z } from 'zod';

export type BackupKind = 'manual' | 'auto' | 'pre-restore';

export const BACKUP_FORMAT_VERSION = 1;

export const backupKindSchema = z.enum(['manual', 'auto', 'pre-restore']);

export const backupManifestSchema = z.object({
  format: z.literal('mutumcash-backup'),
  formatVersion: z.number().int().positive(),
  appVersion: z.string(),
  schemaVersion: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  kind: backupKindSchema,
  folderId: z.string().min(1),
  folderName: z.string(),
});

export type BackupManifest = z.infer<typeof backupManifestSchema>;

export interface BackupEntry {
  fileName: string;
  path: string;
  kind: BackupKind;
  createdAt: string;
  sizeBytes: number;
}

export interface BackupResult {
  path: string;
  createdAt: string;
  sizeBytes: number;
}

export interface BackupList {
  dir: string;
  isDefaultDir: boolean;
  backups: BackupEntry[];
}

export interface BackupConfig {
  backupDir: string | null;
  autoBackup: boolean;
}

export type AutoBackupResult =
  | { ok: true; path: string; at: string }
  | {
      ok: false;
      key: string;
      params: Record<string, string | number>;
      at: string;
    };

export interface BackupInspectionSummary {
  token: string;
  manifest: BackupManifest;
  counts: { accounts: number; transactions: number };
  fileName: string;
  sameFolder: boolean;
}
