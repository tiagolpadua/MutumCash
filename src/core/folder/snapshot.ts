import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from '../db/client';
import { sha256File } from './fsutil';

interface JournalFile {
  entries?: Array<{ when?: unknown }>;
}

/**
 * Copy `db` consistently to `dest` via SQLite's online backup API, switch the
 * snapshot to `journal_mode = DELETE` so no `-wal`/`-shm` sidecars remain,
 * and return its SHA-256 hex digest.
 */
export async function snapshotDb(db: Db, dest: string): Promise<string> {
  await mkdir(dirname(dest), { recursive: true });
  await db.$client.backup(dest);
  const snap = new Database(dest);
  try {
    snap.pragma('journal_mode = DELETE');
  } finally {
    snap.close();
  }
  return sha256File(dest);
}

/**
 * Return the highest `entries[].when` timestamp from
 * `<migrationsFolder>/meta/_journal.json`, or `0` when no entries exist.
 */
export function latestMigration(migrationsFolder: string): number {
  const raw = readFileSync(
    join(migrationsFolder, 'meta', '_journal.json'),
    'utf8',
  );
  const journal = JSON.parse(raw) as JournalFile;
  const entries = Array.isArray(journal.entries) ? journal.entries : [];
  let max = 0;
  for (const entry of entries) {
    if (
      typeof entry.when === 'number' &&
      Number.isFinite(entry.when) &&
      entry.when > max
    ) {
      max = entry.when;
    }
  }
  return max;
}

/**
 * Open `file` read-only and return `MAX(created_at)` from
 * `__drizzle_migrations`, or `0` if the table is missing or empty.
 */
export function dbSchemaVersion(file: string): number {
  const sqlite = new Database(file, { readonly: true });
  try {
    const table = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
      )
      .get();
    if (!table) {
      return 0;
    }
    const row = sqlite
      .prepare('SELECT MAX(created_at) AS version FROM __drizzle_migrations')
      .get() as { version: number | null } | undefined;
    return row?.version ?? 0;
  } finally {
    sqlite.close();
  }
}
