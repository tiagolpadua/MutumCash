import { eq } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { applyLegacyDefaults } from '@core/db/legacy';
import { accounts, categories, settings } from '@core/db/schema';
import { listCategories } from '@core/services/categories';
import { getSettings } from '@core/services/settings';
import en from '@shared/locales/en.json';
import { createEmptyDb } from '../helpers/db';

const EXPENSE = [
  'Alimentação',
  'Moradia',
  'Transporte',
  'Saúde',
  'Educação',
  'Lazer',
  'Compras',
  'Contas e serviços',
  'Outros',
];
const INCOME = ['Salário', 'Investimentos', 'Outros'];

function foundationDb() {
  const db = createEmptyDb();
  db.insert(categories)
    .values([
      ...EXPENSE.map((name) => ({ name, kind: 'expense' as const })),
      ...INCOME.map((name) => ({ name, kind: 'income' as const })),
      { name: 'Mercado', kind: 'expense' as const },
    ])
    .run();
  return db;
}

describe('applyLegacyDefaults', () => {
  test('writes pt-BR/BR/BRL and backfills seed keys; Mercado stays null', () => {
    const db = foundationDb();
    applyLegacyDefaults(db);
    expect(getSettings(db)).toEqual({
      language: 'pt-BR',
      region: 'BR',
      currency: 'BRL',
      minorDigits: 2,
    });
    const rows = db.select().from(categories).all();
    const key = (name: string, kind: string) =>
      rows.find((r) => r.name === name && r.kind === kind)?.seedKey;
    expect(key('Outros', 'expense')).toBe('other_expense');
    expect(key('Outros', 'income')).toBe('other_income');
    expect(key('Alimentação', 'expense')).toBe('food');
    expect(key('Salário', 'income')).toBe('salary');
    expect(key('Mercado', 'expense')).toBeNull();
    expect(rows.filter((r) => r.seedKey).length).toBe(12);
  });

  test('display is pt-BR after backfill; a language change translates', () => {
    const db = foundationDb();
    applyLegacyDefaults(db);
    expect(listCategories(db, {}).map((c) => c.name)).toContain('Alimentação');
    db.update(settings)
      .set({ value: 'en' })
      .where(eq(settings.key, 'language'))
      .run();
    expect(listCategories(db, {}).map((c) => c.name)).toContain(
      en.categories.food,
    );
  });

  test('skips a seed_key already held by another row (no throw)', () => {
    const db = createEmptyDb();
    db.insert(categories)
      .values([
        { name: 'Custom', kind: 'expense', seedKey: 'food' },
        { name: 'Alimentação', kind: 'expense' },
      ])
      .run();
    expect(() => applyLegacyDefaults(db)).not.toThrow();
    const row = db
      .select()
      .from(categories)
      .all()
      .find((r) => r.name === 'Alimentação');
    expect(row?.seedKey).toBeNull();
  });

  test('a legacy DB with only an account counts as data', () => {
    const db = createEmptyDb();
    db.insert(accounts).values({ name: 'a', type: 'checking' }).run();
    applyLegacyDefaults(db);
    expect(getSettings(db)?.currency).toBe('BRL');
  });

  test('no-op on empty DB and when settings exist; idempotent', () => {
    const empty = createEmptyDb();
    applyLegacyDefaults(empty);
    expect(getSettings(empty)).toBeNull();

    const db = foundationDb();
    db.insert(settings)
      .values([
        { key: 'language', value: 'en' },
        { key: 'region', value: 'US' },
        { key: 'currency', value: 'USD' },
      ])
      .run();
    applyLegacyDefaults(db);
    expect(getSettings(db)?.currency).toBe('USD');
    expect(
      db
        .select()
        .from(categories)
        .all()
        .filter((r) => r.seedKey),
    ).toHaveLength(0);

    const legacy = foundationDb();
    applyLegacyDefaults(legacy);
    applyLegacyDefaults(legacy);
    expect(getSettings(legacy)?.language).toBe('pt-BR');
  });
});
