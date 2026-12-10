import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@core/db/client';
import { categories, transactions } from '@core/db/schema';
import { createAccount, setAccountArchived } from '@core/services/accounts';
import {
  createTransaction,
  deleteTransaction,
  listTransactions,
  toggleTransactionPaid,
  updateTransaction,
} from '@core/services/transactions';
import { AppError } from '@shared/errors';
import { createTestDb } from '../helpers/db';

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

const acc = (name = 'A') =>
  createAccount(db, { name, type: 'checking', initialBalanceMinor: 0 });
const cat = (kind: 'income' | 'expense', name = 'C') =>
  db.insert(categories).values({ name, kind }).returning().get();
const base = (accountId: number, over = {}) => ({
  kind: 'expense' as const,
  description: 'Mercado',
  amountMinor: 1_000,
  date: '2026-12-05',
  paid: false,
  accountId,
  ...over,
});
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? e.code : 'other';
  }
  return 'none';
};

describe('transactions', () => {
  test('cria e lista no mês, ordem date desc', () => {
    const a = acc();
    const c = cat('expense', 'Comida');
    createTransaction(db, base(a.id, { date: '2026-12-01' }));
    createTransaction(db, base(a.id, { date: '2026-12-20', categoryId: c.id }));
    const rows = listTransactions(db, { month: '2026-12' });
    expect(rows.map((r) => r.date)).toEqual(['2026-12-20', '2026-12-01']);
    expect(rows[0]).toMatchObject({
      accountName: 'A',
      accountArchived: false,
      categoryName: 'Comida',
    });
    expect(rows[1]!.categoryName).toBeNull();
  });

  test('lista não inclui outro mês', () => {
    const a = acc();
    createTransaction(db, base(a.id, { date: '2026-11-30' }));
    createTransaction(db, base(a.id, { date: '2027-01-01' }));
    expect(listTransactions(db, { month: '2026-12' })).toEqual([]);
  });

  test('filtra por conta e inclui contas arquivadas', () => {
    const a = acc('A');
    const b = acc('B');
    createTransaction(db, base(a.id));
    createTransaction(db, base(b.id));
    setAccountArchived(db, { id: b.id, archived: true });
    expect(listTransactions(db, { month: '2026-12' })).toHaveLength(2);
    const only = listTransactions(db, { month: '2026-12', accountId: b.id });
    expect(only).toHaveLength(1);
    expect(only[0]!.accountArchived).toBe(true);
  });

  test('categoria de outro kind → VALIDATION', () => {
    const a = acc();
    const c = cat('income');
    expect(
      code(() => createTransaction(db, base(a.id, { categoryId: c.id }))),
    ).toBe('VALIDATION');
  });

  test('mudar kind no update valida a categoria existente', () => {
    const a = acc();
    const c = cat('expense');
    const t = createTransaction(db, base(a.id, { categoryId: c.id }));
    expect(
      code(() => updateTransaction(db, { id: t.id, kind: 'income' })),
    ).toBe('VALIDATION');
    const ok = updateTransaction(db, {
      id: t.id,
      kind: 'income',
      categoryId: null,
    });
    expect(ok).toMatchObject({ kind: 'income', categoryId: null });
  });

  test('conta/categoria inexistente → NOT_FOUND', () => {
    const a = acc();
    expect(code(() => createTransaction(db, base(999)))).toBe('NOT_FOUND');
    expect(
      code(() => createTransaction(db, base(a.id, { categoryId: 999 }))),
    ).toBe('NOT_FOUND');
    const t = createTransaction(db, base(a.id));
    expect(
      code(() => updateTransaction(db, { id: t.id, accountId: 999 })),
    ).toBe('NOT_FOUND');
    expect(code(() => updateTransaction(db, { id: 999, notes: 'x' }))).toBe(
      'NOT_FOUND',
    );
  });

  test('create em conta arquivada → VALIDATION', () => {
    const a = acc();
    setAccountArchived(db, { id: a.id, archived: true });
    expect(code(() => createTransaction(db, base(a.id)))).toBe('VALIDATION');
  });

  test('update mantendo a conta arquivada é aceito', () => {
    const a = acc();
    const t = createTransaction(db, base(a.id));
    setAccountArchived(db, { id: a.id, archived: true });
    expect(
      updateTransaction(db, { id: t.id, accountId: a.id, description: 'Novo' })
        .description,
    ).toBe('Novo');
    expect(updateTransaction(db, { id: t.id, notes: 'n' }).notes).toBe('n');
  });

  test('update movendo para outra conta arquivada → VALIDATION', () => {
    const a = acc('A');
    const b = acc('B');
    const t = createTransaction(db, base(a.id));
    setAccountArchived(db, { id: b.id, archived: true });
    expect(
      code(() => updateTransaction(db, { id: t.id, accountId: b.id })),
    ).toBe('VALIDATION');
  });

  test('togglePaid inverte e atualiza updated_at', () => {
    const a = acc();
    const t = createTransaction(db, base(a.id));
    db.update(transactions)
      .set({ updatedAt: '2000-01-01T00:00:00.000Z' })
      .where(eq(transactions.id, t.id))
      .run();
    const r = toggleTransactionPaid(db, { id: t.id });
    expect(r.paid).toBe(true);
    expect(r.updatedAt > '2000-01-01T00:00:00.000Z').toBe(true);
    expect(toggleTransactionPaid(db, { id: t.id }).paid).toBe(false);
    expect(code(() => toggleTransactionPaid(db, { id: 999 }))).toBe(
      'NOT_FOUND',
    );
  });

  test('update atualiza updated_at', () => {
    const a = acc();
    const t = createTransaction(db, base(a.id));
    db.update(transactions)
      .set({ updatedAt: '2000-01-01T00:00:00.000Z' })
      .where(eq(transactions.id, t.id))
      .run();
    const r = updateTransaction(db, { id: t.id, amountMinor: 5 });
    expect(r.amountMinor).toBe(5);
    expect(r.updatedAt > '2000-01-01T00:00:00.000Z').toBe(true);
  });

  test('delete remove; id inexistente → NOT_FOUND', () => {
    const a = acc();
    const t = createTransaction(db, base(a.id));
    expect(deleteTransaction(db, { id: t.id })).toBeNull();
    expect(listTransactions(db, { month: '2026-12' })).toEqual([]);
    expect(code(() => deleteTransaction(db, { id: t.id }))).toBe('NOT_FOUND');
  });

  test('createTransaction validates and inserts inside an immediate transaction', () => {
    const a = acc();
    const spy = vi.spyOn(db, 'transaction');

    createTransaction(db, base(a.id));
    expect(spy).toHaveBeenCalledWith(expect.any(Function), {
      behavior: 'immediate',
    });
  });

  test('updateTransaction, toggleTransactionPaid e deleteTransaction usam transação immediate', () => {
    const a = acc();
    const t = createTransaction(db, base(a.id));
    const spy = vi.spyOn(db, 'transaction');

    updateTransaction(db, { id: t.id, description: 'Editado' });
    expect(spy).toHaveBeenCalledWith(expect.any(Function), {
      behavior: 'immediate',
    });

    spy.mockClear();
    toggleTransactionPaid(db, { id: t.id });
    expect(spy).toHaveBeenCalledWith(expect.any(Function), {
      behavior: 'immediate',
    });

    spy.mockClear();
    deleteTransaction(db, { id: t.id });
    expect(spy).toHaveBeenCalledWith(expect.any(Function), {
      behavior: 'immediate',
    });
  });
});
