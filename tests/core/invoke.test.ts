import { afterEach, expect, test, vi } from 'vitest';
import { createTestDb } from '../helpers/db';
import { invoke, invokeTyped } from '@core/invoke';

afterEach(() => {
  vi.restoreAllMocks();
});

test('sucesso', () => {
  const db = createTestDb();
  expect(invoke(db, 'categories.list', {})).toMatchObject({ ok: true });
});

test('invokeTyped devolve dados tipados', () => {
  const db = createTestDb();
  const r = invokeTyped(db, 'accounts.list', {});
  expect(r).toMatchObject({ ok: true, data: [] });
});

test('operação desconhecida', () => {
  const db = createTestDb();
  expect(invoke(db, 'foo.bar', {})).toEqual({
    ok: false,
    error: {
      code: 'VALIDATION',
      key: 'errors.unknownOperation',
      params: { name: 'foo.bar' },
      message: expect.stringContaining('foo.bar'),
    },
  });
});

test.each(['toString', '__proto__', 'constructor'])(
  'nome herdado do protótipo (%s) é desconhecido',
  (name) => {
    const db = createTestDb();
    expect(invoke(db, name, {})).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'errors.unknownOperation',
        params: { name },
      },
    });
  },
);

test('entrada inválida com chave conhecida', () => {
  const db = createTestDb();
  expect(invoke(db, 'transactions.list', { month: '2026-13' })).toMatchObject({
    ok: false,
    error: {
      code: 'VALIDATION',
      key: 'validation.invalidMonth',
      params: { field: 'month' },
    },
  });
});

test('limite de tamanho informa max', () => {
  const db = createTestDb();
  expect(
    invoke(db, 'accounts.create', {
      name: 'x'.repeat(81),
      type: 'checking',
      initialBalanceMinor: 0,
    }),
  ).toMatchObject({
    error: {
      key: 'validation.tooLong',
      params: { field: 'name', max: 80 },
    },
  });
});

test('issue sem chave própria vira invalidField', () => {
  const db = createTestDb();
  expect(
    invoke(db, 'accounts.archive', { id: 1, archived: 'yes' }),
  ).toMatchObject({
    error: { key: 'validation.invalidField', params: { field: 'archived' } },
  });
});

test('entrada sem caminho vira invalidInput', () => {
  const db = createTestDb();
  expect(invoke(db, 'accounts.list', 'nope')).toMatchObject({
    error: { key: 'validation.invalidInput' },
  });
});

test('erro de regra', () => {
  const db = createTestDb();
  expect(invoke(db, 'accounts.delete', { id: 999 })).toMatchObject({
    ok: false,
    error: { code: 'NOT_FOUND', key: 'errors.accountNotFound' },
  });
});

test('erro inesperado vira INTERNAL', () => {
  const db = createTestDb();
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  db.$client.close();
  expect(invoke(db, 'accounts.list', {})).toEqual({
    ok: false,
    error: {
      code: 'INTERNAL',
      key: 'errors.unexpected',
      params: {},
      message: 'Unexpected error',
    },
  });
  expect(spy).toHaveBeenCalled();
});
