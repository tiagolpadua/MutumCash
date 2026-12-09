import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { AppError } from '@shared/errors';
import {
  BACKUP_FORMAT_VERSION,
  type BackupKind,
  type BackupManifest,
  type BackupResult,
} from '@shared/schemas/backup';
import type { Db } from '../db/client';
import { dbSchemaVersion } from '../folder/snapshot';

export interface BackupFolderRef {
  id: string;
  name: string;
}

export interface CreateBackupOptions {
  outPath: string;
  kind: BackupKind;
  appVersion: string;
  folder: BackupFolderRef;
  now: Date;
}

/**
 * Snapshot `db` synchronously via `VACUUM INTO ?` and package it with a
 * validated `manifest.json` into a zip archive written atomically to `outPath`.
 */
export function createBackup(db: Db, opts: CreateBackupOptions): BackupResult {
  const tmpDb = `${opts.outPath}.db.tmp`;
  const tmpZip = `${opts.outPath}.tmp`;

  try {
    rmSync(tmpDb, { force: true });
    rmSync(tmpZip, { force: true });

    // Bind the target path as a SQL parameter so apostrophes and unicode work safely.
    db.$client.prepare('VACUUM INTO ?').run(tmpDb);

    const schemaVersion = dbSchemaVersion(tmpDb);
    const createdAt = opts.now.toISOString();
    const manifest: BackupManifest = {
      format: 'mutumcash-backup',
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: opts.appVersion,
      schemaVersion,
      createdAt,
      kind: opts.kind,
      folderId: opts.folder.id,
      folderName: opts.folder.name,
    };

    const dbBytes = readFileSync(tmpDb);
    const zipBytes = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
      'mutumcash.db': dbBytes,
    });

    writeFileSync(tmpZip, zipBytes);
    renameSync(tmpZip, opts.outPath);

    return {
      path: opts.outPath,
      createdAt,
      sizeBytes: zipBytes.byteLength,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('INTERNAL', 'errors.backupWriteFailed', {
      path: opts.outPath,
    });
  } finally {
    try {
      rmSync(tmpDb, { force: true });
    } catch {
      // best-effort temp cleanup
    }
    try {
      rmSync(tmpZip, { force: true });
    } catch {
      // best-effort temp cleanup
    }
  }
}
