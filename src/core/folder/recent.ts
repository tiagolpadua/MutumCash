import { join } from 'node:path';
import { z } from 'zod';
import type { RecentEntry } from '@shared/folder';
import { RECENT_FILE, RECENT_MAX } from './constants';
import { readJson, writeFileAtomic } from './fsutil';

export type { RecentEntry } from '@shared/folder';

const recentEntrySchema = z.object({
  path: z.string().min(1),
  name: z.string(),
  folderId: z.string().min(1),
  lastOpenedAt: z.string().min(1),
});

const recentsSchema = z.array(recentEntrySchema);

function recentsPath(userData: string): string {
  return join(userData, RECENT_FILE);
}

/** Read recently opened folders from `userData/recent.json`, or `[]` if missing/corrupt. */
export async function readRecents(userData: string): Promise<RecentEntry[]> {
  const data = await readJson(recentsPath(userData), (raw) => {
    const res = recentsSchema.safeParse(raw);
    return res.success ? res.data : null;
  });
  return data ?? [];
}

async function writeRecents(
  userData: string,
  entries: RecentEntry[],
): Promise<RecentEntry[]> {
  await writeFileAtomic(
    recentsPath(userData),
    JSON.stringify(entries, null, 2),
  );
  return entries;
}

/**
 * Move/insert `entry` at the front of recents, deduping by both `folderId` and
 * `path`, and capping the list at {@link RECENT_MAX}.
 */
export async function touchRecent(
  userData: string,
  entry: Omit<RecentEntry, 'lastOpenedAt'>,
  now: Date,
): Promise<RecentEntry[]> {
  const existing = await readRecents(userData);
  const filtered = existing.filter(
    (item) => item.folderId !== entry.folderId && item.path !== entry.path,
  );
  const updated: RecentEntry[] = [
    { ...entry, lastOpenedAt: now.toISOString() },
    ...filtered,
  ].slice(0, RECENT_MAX);
  return writeRecents(userData, updated);
}

/** Remove any recent entry matching `path` and persist the updated list. */
export async function removeRecent(
  userData: string,
  path: string,
): Promise<RecentEntry[]> {
  const existing = await readRecents(userData);
  const updated = existing.filter((item) => item.path !== path);
  return writeRecents(userData, updated);
}

/** Clear all recent folder entries. */
export async function clearRecents(userData: string): Promise<void> {
  await writeRecents(userData, []);
}
