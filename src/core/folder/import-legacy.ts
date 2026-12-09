import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { DB_FILE } from './constants';
import { createFolder } from './create';
import { exists, isEmptyDir } from './fsutil';
import type { FolderDeps, OpenFolder } from './types';

/** Return the path to the legacy single-installation database inside `userData`. */
export function legacyDbPath(userData: string): string {
  return join(userData, DB_FILE);
}

/** Return `true` only when the unmigrated legacy `mutumcash.db` exists. */
export async function hasLegacyDb(userData: string): Promise<boolean> {
  return exists(legacyDbPath(userData));
}

/**
 * Import the legacy `userData/mutumcash.db` into an empty data folder `target`,
 * checkpointing its WAL first and renaming it to `mutumcash.db.migrated` on success.
 */
export async function importLegacy(
  target: string,
  deps: FolderDeps,
): Promise<{ kind: 'ok'; folder: OpenFolder } | { kind: 'notEmpty' }> {
  if (!(await isEmptyDir(target))) {
    return { kind: 'notEmpty' };
  }

  const legacyPath = legacyDbPath(deps.userData);
  const legacy = new Database(legacyPath, { fileMustExist: true });
  try {
    legacy.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    legacy.close();
  }

  const res = await createFolder(target, deps, legacyPath);
  if (res.kind !== 'ok') {
    return res;
  }

  await rename(legacyPath, `${legacyPath}.migrated`);
  await rm(`${legacyPath}-wal`, { force: true });
  await rm(`${legacyPath}-shm`, { force: true });

  return res;
}
