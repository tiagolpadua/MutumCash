import { access, constants, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { format } from 'date-fns';
import { BACKUPS_DIR, DB_FILE, MANIFEST_FORMAT } from './constants';
import { copyFileAtomic, exists } from './fsutil';
import { readManifest, writeManifest } from './manifest';
import { latestMigration, snapshotDb } from './snapshot';
import { readState, writeState } from './state';
import type { FolderDeps, OpenFolder, PublishResult } from './types';

/**
 * Snapshot `folder.db`, verify the remote manifest has not diverged from the
 * local base, copy the snapshot atomically into `folder.path`, and update the
 * manifest and local state. Never throws on fs errors.
 */
export async function publish(
  folder: OpenFolder,
  deps: FolderDeps,
): Promise<PublishResult> {
  try {
    const state = await readState(folder.cacheDir);
    const baseRevision = state?.baseRevision ?? 0;
    const baseSha256 = state?.baseSha256 ?? '';

    const snapPath = join(folder.cacheDir, 'snapshot.db');
    await rm(snapPath, { force: true });
    const sha256 = await snapshotDb(folder.db, snapPath);
    if (sha256 === baseSha256) {
      return { kind: 'unchanged' };
    }

    await access(folder.path, constants.R_OK | constants.W_OK);

    const manifestRes = await readManifest(folder.path);
    if (manifestRes.kind === 'missing') {
      if (state === null || baseRevision !== 0) {
        return { kind: 'conflict', folderManifest: null };
      }
    } else if (manifestRes.kind === 'ok') {
      const m = manifestRes.manifest;
      if (
        state === null ||
        m.folderId !== folder.folderId ||
        m.revision !== baseRevision ||
        m.sha256 !== baseSha256
      ) {
        return { kind: 'conflict', folderManifest: m };
      }
    } else {
      return { kind: 'conflict', folderManifest: null };
    }

    await copyFileAtomic(snapPath, join(folder.path, DB_FILE));

    const revision = baseRevision + 1;
    const at = deps.now().toISOString();
    await writeManifest(folder.path, {
      format: MANIFEST_FORMAT,
      folderId: folder.folderId,
      revision,
      schemaVersion: latestMigration(deps.migrationsFolder),
      appVersion: deps.appVersion,
      publishedAt: at,
      publishedBy: deps.machine,
      sha256,
    });

    await writeState(folder.cacheDir, {
      folderPath: folder.path,
      baseRevision: revision,
      baseSha256: sha256,
    });

    folder.publishedAt = at;
    return { kind: 'published', revision, at };
  } catch (error) {
    return { kind: 'error', error };
  }
}

/** Return `<base>.db`, or `<base>-<n>.db` for the first `n >= 2` not taken. */
async function firstFreeName(base: string, n: number): Promise<string> {
  const candidate = n === 1 ? `${base}.db` : `${base}-${n}.db`;
  return (await exists(candidate)) ? firstFreeName(base, n + 1) : candidate;
}

/**
 * Copy a losing database file during conflict resolution into
 * `<folderPath>/backups/mutumcash-conflito-<machineName>-<yyyy-MM-dd-HHmm>.db`
 * (suffixed `-2`, `-3`, ... if that name is taken, so earlier backups are never
 * overwritten) and return the destination path.
 */
export async function backupConflictLoser(
  folderPath: string,
  sourceDb: string,
  machineName: string,
  now: Date,
): Promise<string> {
  const safeMachine = machineName.replace(/[/\\]/g, '-');
  const stamp = format(now, 'yyyy-MM-dd-HHmm');
  const base = join(
    folderPath,
    BACKUPS_DIR,
    `mutumcash-conflito-${safeMachine}-${stamp}`,
  );
  const dest = await firstFreeName(base, 1);
  await copyFileAtomic(sourceDb, dest);
  return dest;
}
