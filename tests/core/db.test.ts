import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { categories } from '@core/db/schema';
import { seedCategories } from '@core/db/seed';
import type { Db } from '@core/db/client';
import { createTestDb } from '../helpers/db';

function tableNames(db: Db): string[] {
  const rows = db.$client
    .prepare("select name from sqlite_master where type = 'table'")
    .all() as { name: string }[];
  return rows.map((r) => r.name);
}

function countBy(db: Db, kind: 'income' | 'expense'): number {
  return db
    .select()
    .from(categories)
    .where(sql`${categories.kind} = ${kind}`)
    .all().length;
}

describe('banco', () => {
  test('cria todas as tabelas', () => {
    expect(tableNames(createTestDb())).toEqual(
      expect.arrayContaining([
        'accounts',
        'categories',
        'credit_cards',
        'invoices',
        'recurrences',
        'transactions',
        'transfers',
        'budgets',
        'tags',
        'transaction_tags',
      ]),
    );
  });

  test('foreign_keys ligado', () => {
    expect(
      createTestDb().$client.pragma('foreign_keys', { simple: true }),
    ).toBe(1);
  });

  test('seed cria 9 despesas e 3 receitas e é idempotente', () => {
    const db = createTestDb();
    seedCategories(db, 'en');
    expect(countBy(db, 'expense')).toBe(9);
    expect(countBy(db, 'income')).toBe(3);
  });

  test('seed usa os nomes em português', () => {
    const names = createTestDb()
      .select()
      .from(categories)
      .all()
      .map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'Alimentação',
        'Saúde',
        'Educação',
        'Contas e serviços',
        'Salário',
      ]),
    );
  });

  test('CHECK rejeita lançamento sem conta e sem fatura', () => {
    const db = createTestDb();
    expect(() =>
      db.$client
        .prepare(
          "insert into transactions (kind, description, amount_cents, date, paid) values ('expense','x',1,'2026-12-01',0)",
        )
        .run(),
    ).toThrow(/CHECK/);
  });

  test('CHECK rejeita valor não positivo', () => {
    const db = createTestDb();
    db.$client
      .prepare(
        "insert into accounts (name, type, initial_balance_cents) values ('c','checking',0)",
      )
      .run();
    expect(() =>
      db.$client
        .prepare(
          "insert into transactions (kind, description, amount_cents, date, paid, account_id) values ('expense','x',0,'2026-12-01',0,1)",
        )
        .run(),
    ).toThrow(/CHECK/);
  });
});
