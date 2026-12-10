import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, test } from 'vitest';
import type { Db } from '@core/db/client';
import { categories } from '@core/db/schema';
import { invoke } from '@core/invoke';
import { createAccount } from '@core/services/accounts';
import type { GroupTotal } from '@shared/schemas/transaction';
import { createTestDb, insertTx } from '../helpers/db';

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

const acc = (name = 'Conta A') =>
  createAccount(db, { name, type: 'checking', initialBalanceMinor: 0 });

const categoryBySeed = (seedKey: string) =>
  db.select().from(categories).where(eq(categories.seedKey, seedKey)).get()!;

function groupBy(input: Record<string, unknown>) {
  return invoke(db, 'summary.groupBy', input);
}

function groupByOk(input: Record<string, unknown>): GroupTotal[] {
  const res = groupBy(input);
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(res.error.message);
  return res.data as GroupTotal[];
}

describe('summary.groupBy', () => {
  test('by: category agrupa por categoria traduzida e sem categoria, ordenado por despesas desc', () => {
    const a = acc();
    const food = categoryBySeed('food');

    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 300,
      date: '2026-12-02',
      categoryId: null,
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 1000,
      date: '2026-12-05',
      categoryId: food.id,
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 500,
      date: '2026-12-10',
      categoryId: food.id,
    });

    const rows = groupByOk({
      from: '2026-12-01',
      to: '2026-12-31',
      by: 'category',
    });

    expect(rows).toEqual([
      {
        key: food.id,
        label: 'Alimentação',
        incomeMinor: 0,
        expenseMinor: 1500,
        resultMinor: -1500,
        count: 2,
      },
      {
        key: null,
        label: null,
        incomeMinor: 0,
        expenseMinor: 300,
        resultMinor: -300,
        count: 1,
      },
    ]);
  });

  test('by: month retorna apenas meses com lançamentos em ordem asc com label igual ao key', () => {
    const a = acc();
    insertTx(db, {
      accountId: a.id,
      kind: 'income',
      amountMinor: 2000,
      date: '2026-12-15',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 700,
      date: '2026-12-20',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 400,
      date: '2026-10-05',
    });

    const rows = groupByOk({
      from: '2026-10-01',
      to: '2026-12-31',
      by: 'month',
    });

    expect(rows).toEqual([
      {
        key: '2026-10',
        label: '2026-10',
        incomeMinor: 0,
        expenseMinor: 400,
        resultMinor: -400,
        count: 1,
      },
      {
        key: '2026-12',
        label: '2026-12',
        incomeMinor: 2000,
        expenseMinor: 700,
        resultMinor: 1300,
        count: 2,
      },
    ]);
  });

  test('by: account agrupa por conta com key = id, label = nome e ordem por despesas desc', () => {
    const carteira = acc('Carteira');
    const banco = acc('Banco');

    insertTx(db, {
      accountId: carteira.id,
      kind: 'expense',
      amountMinor: 250,
      date: '2026-12-03',
    });
    insertTx(db, {
      accountId: banco.id,
      kind: 'income',
      amountMinor: 5000,
      date: '2026-12-01',
    });
    insertTx(db, {
      accountId: banco.id,
      kind: 'expense',
      amountMinor: 1200,
      date: '2026-12-04',
    });

    const rows = groupByOk({
      from: '2026-12-01',
      to: '2026-12-31',
      by: 'account',
    });

    expect(rows).toEqual([
      {
        key: banco.id,
        label: 'Banco',
        incomeMinor: 5000,
        expenseMinor: 1200,
        resultMinor: 3800,
        count: 2,
      },
      {
        key: carteira.id,
        label: 'Carteira',
        incomeMinor: 0,
        expenseMinor: 250,
        resultMinor: -250,
        count: 1,
      },
    ]);
  });

  test('filtros kind, accountId e paid são respeitados; sem paid conta pagos e pendentes', () => {
    const a = acc('Conta A');
    const b = acc('Conta B');

    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-12-01',
      paid: true,
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 200,
      date: '2026-12-02',
      paid: false,
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'income',
      amountMinor: 1000,
      date: '2026-12-03',
      paid: true,
    });
    insertTx(db, {
      accountId: b.id,
      kind: 'expense',
      amountMinor: 500,
      date: '2026-12-04',
      paid: true,
    });

    // Sem paid: conta pagos e pendentes
    expect(
      groupByOk({
        from: '2026-12-01',
        to: '2026-12-31',
        by: 'account',
        accountId: a.id,
      }),
    ).toEqual([
      {
        key: a.id,
        label: 'Conta A',
        incomeMinor: 1000,
        expenseMinor: 300,
        resultMinor: 700,
        count: 3,
      },
    ]);

    // paid: true
    expect(
      groupByOk({
        from: '2026-12-01',
        to: '2026-12-31',
        by: 'account',
        accountId: a.id,
        paid: true,
      }),
    ).toEqual([
      {
        key: a.id,
        label: 'Conta A',
        incomeMinor: 1000,
        expenseMinor: 100,
        resultMinor: 900,
        count: 2,
      },
    ]);

    // paid: false
    expect(
      groupByOk({
        from: '2026-12-01',
        to: '2026-12-31',
        by: 'account',
        paid: false,
      }),
    ).toEqual([
      {
        key: a.id,
        label: 'Conta A',
        incomeMinor: 0,
        expenseMinor: 200,
        resultMinor: -200,
        count: 1,
      },
    ]);

    // kind: 'income'
    expect(
      groupByOk({
        from: '2026-12-01',
        to: '2026-12-31',
        by: 'account',
        kind: 'income',
      }),
    ).toEqual([
      {
        key: a.id,
        label: 'Conta A',
        incomeMinor: 1000,
        expenseMinor: 0,
        resultMinor: 1000,
        count: 1,
      },
    ]);
  });

  test('lançamento fora do período não entra e limites from/to são inclusivos', () => {
    const a = acc();
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-11-30',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 200,
      date: '2026-12-01',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 300,
      date: '2026-12-31',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 400,
      date: '2027-01-01',
    });

    expect(
      groupByOk({
        from: '2026-12-01',
        to: '2026-12-31',
        by: 'month',
      }),
    ).toEqual([
      {
        key: '2026-12',
        label: '2026-12',
        incomeMinor: 0,
        expenseMinor: 500,
        resultMinor: -500,
        count: 2,
      },
    ]);
  });

  test('período invertido retorna VALIDATION com validation.rangeInverted', () => {
    expect(
      groupBy({
        from: '2026-12-31',
        to: '2026-12-01',
        by: 'month',
      }),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'validation.rangeInverted',
        params: { field: 'to' },
      },
    });
  });
});
