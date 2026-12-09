import { join } from 'node:path';
import { z } from 'zod';
import { readJson, writeFileAtomic } from './fsutil';
import type { LocalState } from './types';

const STATE_FILE = 'state.json';

const stateSchema = z.object({
  folderPath: z.string().min(1),
  baseRevision: z.number().int().nonnegative(),
  baseSha256: z.string(),
});

/** Return the per-folder local cache directory under `userData`. */
export function cacheDirFor(userData: string, folderId: string): string {
  return join(userData, 'folders', folderId);
}

/** Read and validate `state.json` from `cacheDir`, returning `null` if missing or invalid. */
export async function readState(cacheDir: string): Promise<LocalState | null> {
  return readJson(join(cacheDir, STATE_FILE), (raw) => {
    const res = stateSchema.safeParse(raw);
    return res.success ? res.data : null;
  });
}

/** Atomically write `state.json` inside `cacheDir`. */
export async function writeState(
  cacheDir: string,
  state: LocalState,
): Promise<void> {
  await writeFileAtomic(
    join(cacheDir, STATE_FILE),
    JSON.stringify(state, null, 2),
  );
}
