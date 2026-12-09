import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { openDb, type Db } from '../db/client';
import { isEmptyDir } from './fsutil';
import { publish } from './publish';
import { cacheDirFor, writeState } from './state';
import type { FolderDeps, OpenFolder } from './types';

/**
 * Initialize a new MutumCash data folder in an empty directory, optionally
 * seeding its working copy from an existing SQLite database file, and publish
 * revision 1.
 */
export async function createFolder(
  path: string,
  deps: FolderDeps,
  seedFrom?: string,
): Promise<{ kind: 'ok'; folder: OpenFolder } | { kind: 'notEmpty' }> {
  if (!(await isEmptyDir(path))) {
    return { kind: 'notEmpty' };
  }

  const folderId = randomUUID();
  const cacheDir = cacheDirFor(deps.userData, folderId);
  await mkdir(cacheDir, { recursive: true });

  let db: Db | null = null;
  try {
    const workDbPath = join(cacheDir, 'work.db');
    if (seedFrom) {
      const seedDb = new Database(seedFrom, { readonly: true });
      try {
        await seedDb.backup(workDbPath);
      } finally {
        seedDb.close();
      }
    }

    db = openDb(workDbPath, deps.migrationsFolder);

    await writeState(cacheDir, {
      folderPath: path,
      baseRevision: 0,
      baseSha256: '',
    });

    const folder: OpenFolder = {
      path,
      name: basename(path),
      folderId,
      cacheDir,
      db,
      conflictCopies: [],
      publishedAt: '',
    };

    const res = await publish(folder, deps);
    if (res.kind !== 'published') {
      if (res.kind === 'error') throw res.error;
      throw new Error(`Failed to publish initial folder: ${res.kind}`);
    }

    folder.publishedAt = res.at;
    return { kind: 'ok', folder };
  } catch (err) {
    db?.$client.close();
    await rm(cacheDir, { recursive: true, force: true });
    throw err;
  }
}
