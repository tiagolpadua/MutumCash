import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { BackupFolderRef } from '@core/backup/create';
import { readRecents } from '@core/folder/recent';
import { cacheDirFor } from '@core/folder/state';

export const NO_WORK_COPY_MESSAGE =
  'No MutumCash data folder is ready for AI access. Open MutumCash and choose a data folder first.';

export type HeadlessTarget =
  | { ok: true; dbPath: string; folder: BackupFolderRef }
  | { ok: false; message: string };

/**
 * Resolves which SQLite file a headless `--mcp`/`--cli` run should open.
 *
 * An explicit `--db` path is used as-is. Otherwise the local working copy of
 * the most recently opened data folder is used, and it must already exist:
 * creating an empty one would be overwritten by the next reconcile (losing AI
 * writes), and the legacy `userData/mutumcash.db` path is never used.
 */
export async function resolveHeadlessTarget(opts: {
  db?: string;
  userData: string;
}): Promise<HeadlessTarget> {
  if (opts.db !== undefined) {
    return {
      ok: true,
      dbPath: opts.db,
      folder: { id: 'cli', name: basename(opts.db, '.db') || 'MutumCash' },
    };
  }

  const recent = (await readRecents(opts.userData))[0];
  if (!recent) {
    return { ok: false, message: NO_WORK_COPY_MESSAGE };
  }
  const dbPath = join(cacheDirFor(opts.userData, recent.folderId), 'work.db');
  if (!existsSync(dbPath)) {
    return { ok: false, message: NO_WORK_COPY_MESSAGE };
  }
  return {
    ok: true,
    dbPath,
    folder: { id: recent.folderId, name: recent.name },
  };
}
