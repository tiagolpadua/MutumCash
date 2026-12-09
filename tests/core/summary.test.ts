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
    initialBalanceMinor: 100_00,
  });
  b = createAccount(db, {
    name: 'B',
    type: 'checking',
    initialBalanceMinor: 50_00,
  });
  insertTx(db, {
    accountId: a.id,
    kind: 'income',
    amountMinor: 1000_00,
    paid: true,
    date: '2026-12-05',
  });
  insertTx(db, {
    accountId: a.id,
    kind: 'expense',
    amountMinor: 200_00,
    paid: false,
    date: '2026-12-20',
  });
  insertTx(db, {
    accountId: a.id,
    kind: 'expense',
    amountMinor: 50_00,
    paid: true,
    date: '2027-01-10',
  });
  insertTx(db, {
    accountId: b.id,
    kind: 'expense',
    amountMinor: 30_00,
    paid: true,
    date: '2026-12-03',
  });
  setAccountArchived(db, { id: b.id, archived: true });
});

describe('monthSummary', () => {
  test('resumo geral do mês', () =>
    expect(monthSummary(db, { month: '2026-12' })).toEqual({
      incomeMinor: 1000_00,
      expenseMinor: 230_00,
      resultMinor: 770_00,
      totalBalanceMinor: 1050_00,
      projectedBalanceMinor: 900_00,
    }));
  test('resumo de mês passado = saldo ao fim daquele mês', () =>
    expect(monthSummary(db, { month: '2026-11' }).projectedBalanceMinor).toBe(
      100_00,
    ));
  test('resumo filtrado pela conta arquivada usa só ela', () =>
    expect(
      monthSummary(db, { month: '2026-12', accountId: b.id }),
    ).toMatchObject({
      expenseMinor: 30_00,
      totalBalanceMinor: 20_00,
    }));
  test('conta inexistente → NOT_FOUND', () =>
    expect(() =>
      monthSummary(db, { month: '2026-12', accountId: 999 }),
    ).toThrow(expect.objectContaining({ key: 'errors.accountNotFound' })));
  test('mês vazio zera tudo', () => {
    const r = monthSummary(db, { month: '2026-10' });
    expect(r).toMatchObject({
      incomeMinor: 0,
      expenseMinor: 0,
      resultMinor: 0,
    });
  });
});
