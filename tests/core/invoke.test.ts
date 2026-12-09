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
    error: { code: 'VALIDATION', message: 'Operação desconhecida: foo.bar' },
  });
});

test.each(['toString', '__proto__', 'constructor'])(
  'nome herdado do protótipo (%s) é desconhecido',
  (name) => {
    const db = createTestDb();
    expect(invoke(db, name, {})).toEqual({
      ok: false,
      error: { code: 'VALIDATION', message: `Operação desconhecida: ${name}` },
    });
  },
);

test('entrada inválida', () => {
  const db = createTestDb();
  const r = invoke(db, 'transactions.list', { month: '2026-13' });
  expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  if (!r.ok) expect(r.error.message).toMatch(/^month: /);
});

test('erro de regra', () => {
  const db = createTestDb();
  expect(invoke(db, 'accounts.delete', { id: 999 })).toMatchObject({
    ok: false,
    error: { code: 'NOT_FOUND' },
  });
});

test('erro inesperado vira INTERNAL', () => {
  const db = createTestDb();
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  db.$client.close();
  expect(invoke(db, 'accounts.list', {})).toEqual({
    ok: false,
    error: { code: 'INTERNAL', message: 'Erro inesperado' },
  });
  expect(spy).toHaveBeenCalled();
});
