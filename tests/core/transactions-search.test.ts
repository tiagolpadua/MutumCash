import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Db } from '@core/db/client';
import { invoke } from '@core/invoke';
import { createAccount, setAccountArchived } from '@core/services/accounts';
import type { TransactionSearchResult } from '@shared/schemas/transaction';
import { createTestDb, insertTx } from '../helpers/db';

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

const acc = (name = 'Conta A') =>
  createAccount(db, { name, type: 'checking', initialBalanceMinor: 0 });

function search(input: Record<string, unknown> = {}) {
  return invoke(db, 'transactions.search', input);
}

function searchOk(
  input: Record<string, unknown> = {},
): TransactionSearchResult {
  const res = search(input);
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(res.error.message);
  return res.data as TransactionSearchResult;
}

describe('transactions.search', () => {
  test('sem filtros retorna todos em ordem date desc, id desc com total', () => {
    const a = acc();
    const id1 = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-01-10',
      description: 'Primeiro',
    });
    const id2 = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 200,
      date: '2026-03-05',
      description: 'Mesmo dia A',
    });
    const id3 = insertTx(db, {
      accountId: a.id,
      kind: 'income',
      amountMinor: 300,
      date: '2026-03-05',
      description: 'Mesmo dia B',
    });

    const data = searchOk({});
    expect(data.total).toBe(3);
    expect(data.items.map((r) => r.id)).toEqual([id3, id2, id1]);
  });

  test('from e to são inclusivos nos dois extremos', () => {
    const a = acc();
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-05-31',
    });
    const inStart = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-01',
    });
    const inMid = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-15',
    });
    const inEnd = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-30',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-07-01',
    });

    const data = searchOk({ from: '2026-06-01', to: '2026-06-30' });
    expect(data.total).toBe(3);
    expect(data.items.map((r) => r.id)).toEqual([inEnd, inMid, inStart]);
  });

  test('filtra por accountId, kind, paid e minMinor/maxMinor inclusivos', () => {
    const a = acc('A');
    const b = acc('B');
    const t1 = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 500,
      date: '2026-06-01',
      paid: true,
    });
    const t2 = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 1000,
      date: '2026-06-02',
      paid: false,
    });
    const t3 = insertTx(db, {
      accountId: b.id,
      kind: 'income',
      amountMinor: 1500,
      date: '2026-06-03',
      paid: true,
    });
    const t4 = insertTx(db, {
      accountId: b.id,
      kind: 'expense',
      amountMinor: 2000,
      date: '2026-06-04',
      paid: true,
    });

    expect(searchOk({ accountId: a.id }).items.map((r) => r.id)).toEqual([
      t2,
      t1,
    ]);
    expect(searchOk({ kind: 'income' }).items.map((r) => r.id)).toEqual([t3]);
    expect(searchOk({ paid: false }).items.map((r) => r.id)).toEqual([t2]);
    expect(searchOk({ paid: true }).items.map((r) => r.id)).toEqual([
      t4,
      t3,
      t1,
    ]);
    expect(
      searchOk({ minMinor: 500, maxMinor: 1500 }).items.map((r) => r.id),
    ).toEqual([t3, t2, t1]);
    expect(searchOk({ minMinor: 1500 }).items.map((r) => r.id)).toEqual([
      t4,
      t3,
    ]);
    expect(searchOk({ maxMinor: 500 }).items.map((r) => r.id)).toEqual([t1]);
  });

  test('categoryId: null retorna só sem categoria; categoryId: 3 retorna só a 3', () => {
    const a = acc();
    const semCat = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-01',
      categoryId: null,
    });
    const cat3 = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 200,
      date: '2026-06-02',
      categoryId: 3,
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 300,
      date: '2026-06-03',
      categoryId: 1,
    });

    const withoutCat = searchOk({ categoryId: null });
    expect(withoutCat.total).toBe(1);
    expect(withoutCat.items.map((r) => r.id)).toEqual([semCat]);

    const onlyCat3 = searchOk({ categoryId: 3 });
    expect(onlyCat3.total).toBe(1);
    expect(onlyCat3.items.map((r) => r.id)).toEqual([cat3]);
  });

  test('text faz busca case-insensitive em description e notes', () => {
    const a = acc();
    const inDesc = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-01',
      description: 'Mercado',
    });
    const inNotes = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 200,
      date: '2026-06-02',
      description: 'Compra online',
      notes: 'mercado livre',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 300,
      date: '2026-06-03',
      description: 'Padaria',
      notes: 'pao frances',
    });

    const data = searchOk({ text: 'merc' });
    expect(data.total).toBe(2);
    expect(data.items.map((r) => r.id)).toEqual([inNotes, inDesc]);
  });

  test('text escapa %, _ e \\ literalmente no LIKE', () => {
    const a = acc();
    const matchPercent = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-01',
      description: 'Cupom 50% off',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-02',
      description: 'Cupom 500 off',
    });
    const matchUnderscore = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-03',
      description: 'item_a',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-04',
      description: 'itemXa',
    });
    const matchBackslash = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-05',
      description: 'c:\\pasta',
    });

    const r1 = searchOk({ text: '50%' });
    expect(r1.total).toBe(1);
    expect(r1.items.map((r) => r.id)).toEqual([matchPercent]);

    const r2 = searchOk({ text: 'item_a' });
    expect(r2.total).toBe(1);
    expect(r2.items.map((r) => r.id)).toEqual([matchUnderscore]);

    const r3 = searchOk({ text: 'c:\\' });
    expect(r3.total).toBe(1);
    expect(r3.items.map((r) => r.id)).toEqual([matchBackslash]);
  });

  test('paginação com limit e offset preserva total', () => {
    const a = acc();
    const ids: number[] = [];
    for (let i = 1; i <= 5; i++) {
      ids.push(
        insertTx(db, {
          accountId: a.id,
          kind: 'expense',
          amountMinor: i * 100,
          date: `2026-06-0${i}`,
        }),
      );
    }
    // Order is date desc: [ids[4], ids[3], ids[2], ids[1], ids[0]]
    // 3rd and 4th items (offset 2, limit 2): [ids[2], ids[1]]
    const data = searchOk({ limit: 2, offset: 2 });
    expect(data.total).toBe(5);
    expect(data.items).toHaveLength(2);
    expect(data.items.map((r) => r.id)).toEqual([ids[2], ids[1]]);
  });

  test('limit > 1000 e intervalo invertido retornam VALIDATION', () => {
    expect(search({ limit: 1001 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });

    expect(search({ from: '2026-12-10', to: '2026-12-01' })).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'validation.rangeInverted',
        params: { field: 'to' },
      },
    });
  });

  test('itens trazem accountName, accountArchived e categoryName como em transactions.list', () => {
    const a = acc('Carteira');
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 500,
      date: '2026-06-10',
      categoryId: 1,
    });
    setAccountArchived(db, { id: a.id, archived: true });

    const data = searchOk({});
    expect(data.items[0]).toMatchObject({
      accountName: 'Carteira',
      accountArchived: true,
      categoryName: 'Alimentação',
    });
  });
});

describe('transactions.search: Unicode and consistency', () => {
  test('text is case-insensitive for non-ASCII letters in both directions', () => {
    const a = acc();
    const upperDesc = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-01',
      description: 'CONTA DE ÁGUA',
    });
    const lowerNotes = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 200,
      date: '2026-06-02',
      description: 'Boleto',
      notes: 'água e esgoto',
    });
    const cafe = insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 300,
      date: '2026-06-03',
      description: 'café da manhã',
    });

    const lower = searchOk({ text: 'água' });
    expect(lower.total).toBe(2);
    expect(lower.items.map((r) => r.id)).toEqual([lowerNotes, upperDesc]);

    const upper = searchOk({ text: 'ÁGUA' });
    expect(upper.total).toBe(2);
    expect(upper.items.map((r) => r.id)).toEqual([lowerNotes, upperDesc]);

    const mixed = searchOk({ text: 'CAFÉ DA MANHÃ' });
    expect(mixed.items.map((r) => r.id)).toEqual([cafe]);
  });

  test('count and page are read inside one transaction', () => {
    const a = acc();
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-06-01',
    });
    const spy = vi.spyOn(db, 'transaction');

    const data = searchOk({});
    expect(data.total).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
