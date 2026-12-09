import { beforeEach, describe, expect, test } from 'vitest';
import type { Db } from '@core/db/client';
import { createAccount, setAccountArchived } from '@core/services/accounts';
import { monthSummary } from '@core/services/summary';
import { createTestDb, insertTx } from '../helpers/db';

let db: Db;
let a: { id: number };
let b: { id: number };
beforeEach(() => {
  db = createTestDb();
  a = createAccount(db, {
    name: 'A',
    type: 'checking',
    initialBalanceCents: 100_00,
  });
  b = createAccount(db, {
    name: 'B',
    type: 'checking',
    initialBalanceCents: 50_00,
  });
  insertTx(db, {
    accountId: a.id,
    kind: 'income',
    amountCents: 1000_00,
    paid: true,
    date: '2026-12-05',
  });
  insertTx(db, {
    accountId: a.id,
    kind: 'expense',
    amountCents: 200_00,
    paid: false,
    date: '2026-12-20',
  });
  insertTx(db, {
    accountId: a.id,
    kind: 'expense',
    amountCents: 50_00,
    paid: true,
    date: '2027-01-10',
  });
  insertTx(db, {
    accountId: b.id,
    kind: 'expense',
    amountCents: 30_00,
    paid: true,
    date: '2026-12-03',
  });
  setAccountArchived(db, { id: b.id, archived: true });
});

describe('monthSummary', () => {
  test('resumo geral do mês', () =>
    expect(monthSummary(db, { month: '2026-12' })).toEqual({
      incomeCents: 1000_00,
      expenseCents: 230_00,
      resultCents: 770_00,
      totalBalanceCents: 1050_00,
      projectedBalanceCents: 900_00,
    }));
  test('resumo de mês passado = saldo ao fim daquele mês', () =>
    expect(monthSummary(db, { month: '2026-11' }).projectedBalanceCents).toBe(
      100_00,
    ));
  test('resumo filtrado pela conta arquivada usa só ela', () =>
    expect(
      monthSummary(db, { month: '2026-12', accountId: b.id }),
    ).toMatchObject({
      expenseCents: 30_00,
      totalBalanceCents: 20_00,
    }));
  test('conta inexistente → NOT_FOUND', () =>
    expect(() =>
      monthSummary(db, { month: '2026-12', accountId: 999 }),
    ).toThrow(expect.objectContaining({ key: 'errors.accountNotFound' })));
  test('mês vazio zera tudo', () => {
    const r = monthSummary(db, { month: '2026-10' });
    expect(r).toMatchObject({
      incomeCents: 0,
      expenseCents: 0,
      resultCents: 0,
    });
  });
});
