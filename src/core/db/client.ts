import Database from 'better-sqlite3';
import {
  drizzle,
  type BetterSQLite3Database,
} from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';
import { applyLegacyDefaults } from './legacy';

export type Db = BetterSQLite3Database<typeof schema> & {
  $client: Database.Database;
};

/**
 * SQL function name for Unicode-aware lowercasing. SQLite's built-in `lower()`
 * only folds ASCII: `lower('ÁGUA')` returns `'Água'`.
 */
export const UNICODE_LOWER = 'unicode_lower';

function registerFunctions(sqlite: Database.Database): void {
  sqlite.function(UNICODE_LOWER, { deterministic: true }, (value: unknown) =>
    value === null || value === undefined ? null : String(value).toLowerCase(),
  );
}

export function openDb(path: string, migrationsFolder: string): Db {
  const sqlite = new Database(path);
  registerFunctions(sqlite);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  applyLegacyDefaults(db);
  return db;
}
