import { beforeEach, describe, expect, test } from 'vitest';
import type { Db } from '@core/db/client';
import {
  createAccount,
  deleteAccount,
  getAccountOrThrow,
  listAccounts,
  setAccountArchived,
  updateAccount,
} from '@core/services/accounts';
import { getCategoryOrThrow, listCategories } from '@core/services/categories';
import { createTestDb, insertTx } from '../helpers/db';

let db: Db;
beforeEach(() => {
  db = createTestDb();
});

const mk = (initialBalanceCents = 0) =>
  createAccount(db, { name: 'Nubank', type: 'checking', initialBalanceCents });

describe('accounts', () => {
  test('lista ordenada por nome sem diferenciar maiúsculas', () => {
    for (const name of ['banco', 'Zeta', 'Alfa', 'caixa']) {
      createAccount(db, { name, type: 'checking', initialBalanceCents: 0 });
    }
    expect(listAccounts(db, {}).map((a) => a.name)).toEqual([
      'Alfa',
      'banco',
      'caixa',
      'Zeta',
    ]);
  });

  test('saldo atual considera só pagos, inclusive com data futura', () => {
    const a = mk(10_000);
    insertTx(db, {
      accountId: a.id,
      kind: 'income',
      amountCents: 5_000,
      paid: true,
      date: '2026-12-01',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountCents: 2_000,
      paid: true,
      date: '2027-03-01',
    });
    insertTx(db, {
      accountId: a.id,
      kind: 'expense',
      amountCents: 9_999,
      paid: false,
      date: '2026-12-02',
    });
    expect(listAccounts(db, {})[0]?.currentBalanceCents).toBe(13_000);
  });

  test('saldo inicial negativo', () => {
    const a = mk(-10_000);
    insertTx(db, {
      accountId: a.id,
      kind: 'income',
      amountCents: 5_000,
      paid: true,
      date: '2026-12-01',
    });
    expect(listAccounts(db, {})[0]?.currentBalanceCents).toBe(-5_000);
  });

  test('arquivadas ficam fora por padrão e aparecem com includeArchived', () => {
    const a = mk();
    setAccountArchived(db, { id: a.id, archived: true });
    expect(listAccounts(db, {})).toHaveLength(0);
    expect(listAccounts(db, { includeArchived: true })).toHaveLength(1);
  });

  test('lista ordenada por nome e retorna só campos do tipo', () => {
    createAccount(db, { name: 'Z', type: 'wallet', initialBalanceCents: 0 });
    createAccount(db, { name: 'A', type: 'wallet', initialBalanceCents: 0 });
    const l = listAccounts(db, {});
    expect(l.map((x) => x.name)).toEqual(['A', 'Z']);
    expect(Object.keys(l[0] ?? {}).toSorted()).toEqual(
      [
        'archived',
        'color',
        'createdAt',
        'currentBalanceCents',
        'id',
        'initialBalanceCents',
        'name',
        'type',
        'updatedAt',
      ].toSorted(),
    );
  });

  test('update altera campos e atualiza updatedAt', async () => {
    const a = mk();
    await new Promise((r) => setTimeout(r, 5));
    const u = updateAccount(db, { id: a.id, name: 'Outro' });
    expect(u.name).toBe('Outro');
    expect(u.type).toBe('checking');
    expect(u.updatedAt > a.updatedAt).toBe(true);
    expect(u.updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  test('archive atualiza updatedAt', async () => {
    const a = mk();
    await new Promise((r) => setTimeout(r, 5));
    const u = setAccountArchived(db, { id: a.id, archived: true });
    expect(u.archived).toBe(true);
    expect(u.updatedAt > a.updatedAt).toBe(true);
  });

  test('excluir conta com lançamentos → CONFLICT', () => {
    const a = mk();
    insertTx(db, {
      accountId: a.id,
      kind: 'income',
      amountCents: 1,
      date: '2026-12-01',
    });
    expect(() => deleteAccount(db, { id: a.id })).toThrow(
      expect.objectContaining({
        code: 'CONFLICT',
        message: 'Esta conta tem lançamentos. Arquive-a em vez de excluir.',
      }),
    );
  });

  test('excluir conta sem lançamentos funciona', () => {
    const a = mk();
    expect(deleteAccount(db, { id: a.id })).toBeNull();
    expect(listAccounts(db, { includeArchived: true })).toHaveLength(0);
  });

  test('update/archive/delete/get de id inexistente → NOT_FOUND', () => {
    const nf = expect.objectContaining({
      code: 'NOT_FOUND',
      message: 'Conta não encontrada',
    });
    expect(() => updateAccount(db, { id: 99, name: 'x' })).toThrow(nf);
    expect(() => setAccountArchived(db, { id: 99, archived: true })).toThrow(
      nf,
    );
    expect(() => deleteAccount(db, { id: 99 })).toThrow(nf);
    expect(() => getAccountOrThrow(db, 99)).toThrow(nf);
  });
});

describe('categories', () => {
  test('listCategories filtra por kind', () => {
    expect(listCategories(db, { kind: 'income' })).toHaveLength(3);
    expect(listCategories(db, { kind: 'expense' })).toHaveLength(9);
    expect(listCategories(db, {})).toHaveLength(12);
  });
  test('getCategoryOrThrow', () => {
    const c = listCategories(db, {})[0]!;
    expect(getCategoryOrThrow(db, c.id)).toEqual(c);
    expect(() => getCategoryOrThrow(db, 9999)).toThrow(
      expect.objectContaining({
        code: 'NOT_FOUND',
        message: 'Categoria não encontrada',
      }),
    );
  });
});
