import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Db } from '@core/db/client';
import { categories, transactions } from '@core/db/schema';
import { invoke } from '@core/invoke';
import { createAccount, setAccountArchived } from '@core/services/accounts';
import { createTransaction } from '@core/services/transactions';
import type { CreateManyResult } from '@shared/schemas/transaction';
import { createTestDb } from '../helpers/db';

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

const acc = (name = 'Checking') =>
  createAccount(db, { name, type: 'checking', initialBalanceMinor: 0 });

const cat = (kind: 'income' | 'expense', name = 'Category') =>
  db.insert(categories).values({ name, kind }).returning().get();

const txItem = (accountId: number, over = {}) => ({
  kind: 'expense' as const,
  description: 'Grocery',
  amountMinor: 1_000,
  date: '2026-12-05',
  paid: true,
  accountId,
  ...over,
});

const allTransactions = () => db.select().from(transactions).all();

describe('transactions.createMany', () => {
  test('creates 3 valid items when dryRun is false', () => {
    const a = acc();
    const items = [
      txItem(a.id, { description: 'Coffee', amountMinor: 500 }),
      txItem(a.id, { description: 'Lunch', amountMinor: 2_500 }),
      txItem(a.id, {
        kind: 'income',
        description: 'Refund',
        amountMinor: 1_200,
      }),
    ];

    const res = invoke(db, 'transactions.createMany', { items, dryRun: false });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as CreateManyResult;
    expect(data.created).toHaveLength(3);
    expect(data.duplicates).toEqual([]);
    expect(data.created.map((t) => t.description)).toEqual([
      'Coffee',
      'Lunch',
      'Refund',
    ]);
    expect(allTransactions()).toHaveLength(3);
  });

  test('does not write anything when dryRun is true', () => {
    const a = acc();
    const items = [
      txItem(a.id, { description: 'Coffee', amountMinor: 500 }),
      txItem(a.id, { description: 'Lunch', amountMinor: 2_500 }),
      txItem(a.id, { description: 'Dinner', amountMinor: 4_000 }),
    ];

    const res = invoke(db, 'transactions.createMany', { items, dryRun: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as CreateManyResult;
    expect(data.created).toEqual([]);
    expect(data.duplicates).toEqual([]);
    expect(allTransactions()).toHaveLength(0);
  });

  test('rolls back entire batch when an item targets an archived account', () => {
    const active = acc('Active');
    const archived = acc('Archived');
    setAccountArchived(db, { id: archived.id, archived: true });

    const items = [
      txItem(active.id, { description: 'Item 0', amountMinor: 1_000 }),
      txItem(archived.id, { description: 'Item 1', amountMinor: 2_000 }),
      txItem(active.id, { description: 'Item 2', amountMinor: 3_000 }),
    ];

    const res = invoke(db, 'transactions.createMany', { items, dryRun: false });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('VALIDATION');
    expect(res.error.key).toBe('errors.accountArchived');
    expect(allTransactions()).toHaveLength(0);

    const dryRes = invoke(db, 'transactions.createMany', {
      items,
      dryRun: true,
    });
    expect(dryRes.ok).toBe(false);
    if (dryRes.ok) return;
    expect(dryRes.error.code).toBe('VALIDATION');
    expect(dryRes.error.key).toBe('errors.accountArchived');
    expect(allTransactions()).toHaveLength(0);
  });

  test('reports nested field path when an item fails schema validation', () => {
    const a = acc();
    const items = [
      txItem(a.id, { description: 'Item 0', amountMinor: 1_000 }),
      txItem(a.id, { description: 'Item 1', amountMinor: 2_000 }),
      txItem(a.id, { description: 'Item 2', amountMinor: 0 }),
    ];

    const res = invoke(db, 'transactions.createMany', { items, dryRun: false });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('VALIDATION');
    expect(res.error.params.field).toBe('items.2.amountMinor');
    expect(allTransactions()).toHaveLength(0);
  });

  test('aborts entire batch when an item has a category with mismatched kind', () => {
    const a = acc();
    const incomeCat = cat('income', 'Salary');
    const items = [
      txItem(a.id, { description: 'Valid item', amountMinor: 1_000 }),
      txItem(a.id, {
        kind: 'expense',
        description: 'Wrong category',
        amountMinor: 2_000,
        categoryId: incomeCat.id,
      }),
    ];

    const res = invoke(db, 'transactions.createMany', { items, dryRun: false });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('VALIDATION');
    expect(res.error.key).toBe('errors.categoryKindMismatch');
    expect(allTransactions()).toHaveLength(0);
  });

  test('returns duplicate hints for existing and in-batch matches in both modes and still creates when dryRun is false', () => {
    const a = acc();
    const existing = createTransaction(
      db,
      txItem(a.id, {
        kind: 'expense',
        description: 'Existing grocery',
        amountMinor: 4_590,
        date: '2026-12-05',
      }),
    );

    const items = [
      txItem(a.id, {
        kind: 'expense',
        description: 'Same as existing',
        amountMinor: 4_590,
        date: '2026-12-05',
      }),
      txItem(a.id, {
        kind: 'expense',
        description: 'New item',
        amountMinor: 7_500,
        date: '2026-12-06',
      }),
      txItem(a.id, {
        kind: 'expense',
        description: 'Copy of new item',
        amountMinor: 7_500,
        date: '2026-12-06',
      }),
    ];

    const expectedDuplicates = [
      { index: 0, existingIds: [existing.id], batchIndexes: [] },
      { index: 1, existingIds: [], batchIndexes: [2] },
      { index: 2, existingIds: [], batchIndexes: [1] },
    ];

    const dryRes = invoke(db, 'transactions.createMany', {
      items,
      dryRun: true,
    });
    expect(dryRes.ok).toBe(true);
    if (!dryRes.ok) return;
    const dryData = dryRes.data as CreateManyResult;
    expect(dryData.created).toEqual([]);
    expect(dryData.duplicates).toEqual(expectedDuplicates);
    expect(allTransactions()).toHaveLength(1);

    const realRes = invoke(db, 'transactions.createMany', {
      items,
      dryRun: false,
    });
    expect(realRes.ok).toBe(true);
    if (!realRes.ok) return;
    const realData = realRes.data as CreateManyResult;
    expect(realData.created).toHaveLength(3);
    expect(realData.duplicates).toEqual(expectedDuplicates);
    expect(allTransactions()).toHaveLength(4);
  });

  test('rejects missing dryRun, empty items, and more than 500 items', () => {
    const a = acc();
    const one = txItem(a.id);

    const missingDryRun = invoke(db, 'transactions.createMany', {
      items: [one],
    });
    expect(missingDryRun).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION', params: { field: 'dryRun' } },
    });

    const emptyItems = invoke(db, 'transactions.createMany', {
      items: [],
      dryRun: true,
    });
    expect(emptyItems).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION', params: { field: 'items' } },
    });

    const tooManyItems = invoke(db, 'transactions.createMany', {
      items: Array.from({ length: 501 }, () => one),
      dryRun: true,
    });
    expect(tooManyItems).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION', params: { field: 'items' } },
    });
  });

  test('runs inside an immediate transaction', () => {
    const a = acc();
    const spy = vi.spyOn(db, 'transaction');

    const res = invoke(db, 'transactions.createMany', {
      items: [txItem(a.id)],
      dryRun: false,
    });
    expect(res.ok).toBe(true);
    expect(spy).toHaveBeenCalledWith(expect.any(Function), {
      behavior: 'immediate',
    });
  });

  test.each([false, true])(
    'business-rule errors name the failing item index (dryRun=%s)',
    (dryRun) => {
      const a = acc();
      const archived = acc('Old');
      setAccountArchived(db, { id: archived.id, archived: true });
      const income = cat('income', 'Salary');

      const archivedRes = invoke(db, 'transactions.createMany', {
        items: [txItem(a.id), txItem(archived.id, { amountMinor: 7 })],
        dryRun,
      });
      expect(archivedRes).toMatchObject({
        ok: false,
        error: {
          code: 'VALIDATION',
          key: 'errors.accountArchived',
          params: { index: 1, field: 'items.1.accountId' },
        },
      });

      const missingRes = invoke(db, 'transactions.createMany', {
        items: [txItem(999_999)],
        dryRun,
      });
      expect(missingRes).toMatchObject({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          key: 'errors.accountNotFound',
          params: { index: 0, field: 'items.0.accountId' },
        },
      });

      const kindRes = invoke(db, 'transactions.createMany', {
        items: [
          txItem(a.id),
          txItem(a.id, { amountMinor: 2 }),
          txItem(a.id, { amountMinor: 3, categoryId: income.id }),
        ],
        dryRun,
      });
      expect(kindRes).toMatchObject({
        ok: false,
        error: {
          code: 'VALIDATION',
          key: 'errors.categoryKindMismatch',
          params: { index: 2, field: 'items.2.categoryId' },
        },
      });
      expect(kindRes).toMatchObject({
        error: {
          message: 'The category does not match the transaction type',
        },
      });
      expect(allTransactions()).toEqual([]);
    },
  );
});
