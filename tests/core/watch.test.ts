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
  createAccount(db, { name: 'X', type: 'wallet', initialBalanceMinor: 0 });

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'mutum-watch-'));
  const file = join(dir, 'test.db');
  a = openDb(file, 'drizzle');
  b = openDb(file, 'drizzle');
});

afterEach(() => {
  vi.restoreAllMocks();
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

test('erro SQLITE_BUSY com banco aberto não para o watcher', () => {
  let calls = 0;
  const fakeDb = {
    $client: {
      open: true,
      pragma: vi.fn<() => number>(() => {
        calls += 1;
        if (calls === 2) {
          throw Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' });
        }
        return calls;
      }),
    },
  } as unknown as Db;

  const spy = vi.fn<() => void>();
  const stop = watchExternalChanges(fakeDb, spy, 100);
  vi.advanceTimersByTime(100);
  expect(spy).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  expect(spy).toHaveBeenCalledTimes(1);
  stop();
});

test('erro em onChange é logado e não interrompe mudanças seguintes', () => {
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const boom = new Error('boom');
  const spy = vi
    .fn<() => void>()
    .mockImplementationOnce(() => {
      throw boom;
    })
    .mockImplementation(() => {});

  const stop = watchExternalChanges(a, spy, 100);
  mk(b);
  vi.advanceTimersByTime(150);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(errSpy).toHaveBeenCalledWith(boom);

  mk(b);
  vi.advanceTimersByTime(150);
  expect(spy).toHaveBeenCalledTimes(2);
  stop();
});

test('para o timer quando pragma lança e $client.open é false', () => {
  let open = true;
  let calls = 0;
  const pragma = vi.fn<() => number>(() => {
    calls += 1;
    if (calls >= 2) {
      open = false;
      throw new Error('database connection is not open');
    }
    return 1;
  });
  const fakeDb = {
    $client: {
      get open() {
        return open;
      },
      pragma,
    },
  } as unknown as Db;

  const spy = vi.fn<() => void>();
  watchExternalChanges(fakeDb, spy, 100);
  vi.advanceTimersByTime(100);
  pragma.mockClear();
  vi.advanceTimersByTime(5_000);
  expect(pragma).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
