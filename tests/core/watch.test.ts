import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDb, type Db } from '@core/db/client';
import { createAccount } from '@core/services/accounts';
import { watchExternalChanges } from '@core/watch';

let dir: string;
let a: Db;
let b: Db;
const mk = (db: Db) =>
  createAccount(db, { name: 'X', type: 'wallet', initialBalanceCents: 0 });

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'mutum-watch-'));
  const file = join(dir, 'test.db');
  a = openDb(file, 'drizzle');
  b = openDb(file, 'drizzle');
});

afterEach(() => {
  vi.useRealTimers();
  for (const d of [a, b]) {
    try {
      d.$client.close();
    } catch {
      // já fechado
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

test('escrita de outra conexão dispara', () => {
  const spy = vi.fn<() => void>();
  const stop = watchExternalChanges(a, spy, 100);
  mk(b);
  vi.advanceTimersByTime(150);
  expect(spy).toHaveBeenCalledTimes(1);
  stop();
});

test('escrita da própria conexão não dispara', () => {
  const spy = vi.fn<() => void>();
  const stop = watchExternalChanges(a, spy, 100);
  mk(a);
  vi.advanceTimersByTime(500);
  expect(spy).not.toHaveBeenCalled();
  stop();
});

test('stop interrompe', () => {
  const spy = vi.fn<() => void>();
  const stop = watchExternalChanges(a, spy, 100);
  stop();
  mk(b);
  vi.advanceTimersByTime(500);
  expect(spy).not.toHaveBeenCalled();
});

test('banco fechado para o watcher sem lançar', () => {
  const spy = vi.fn<() => void>();
  watchExternalChanges(a, spy, 100);
  a.$client.close();
  expect(() => vi.advanceTimersByTime(500)).not.toThrow();
  mk(b);
  vi.advanceTimersByTime(500);
  expect(spy).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
