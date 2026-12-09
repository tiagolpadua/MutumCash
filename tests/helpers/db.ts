import { openDb, type Db } from '@core/db/client';

export function createTestDb(): Db {
  return openDb(':memory:', 'drizzle');
}
