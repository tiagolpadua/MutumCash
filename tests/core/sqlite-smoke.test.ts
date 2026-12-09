import Database from 'better-sqlite3';
import { expect, test } from 'vitest';

test('better-sqlite3 abre banco em memória', () => {
  const db = new Database(':memory:');
  expect(db.prepare('select 1 as x').get()).toEqual({ x: 1 });
  db.close();
});
