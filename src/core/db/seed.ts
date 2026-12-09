import { categories } from './schema';
import type { Db } from './client';
import type { Language } from '@shared/i18n';
import { getI18n } from '../i18n';

const EXPENSE_SEED_KEYS = [
  'food',
  'housing',
  'transport',
  'health',
  'education',
  'leisure',
  'shopping',
  'bills',
  'other_expense',
] as const;
const INCOME_SEED_KEYS = ['salary', 'investments', 'other_income'] as const;

export function seedCategories(db: Db, language: Language): void {
  if (db.select().from(categories).limit(1).all().length > 0) return;
  const i18n = getI18n(language);
  const row = (seedKey: string, kind: 'income' | 'expense') => ({
    seedKey,
    kind,
    name: i18n.t(`categories.${seedKey}` as never) as string,
  });
  db.insert(categories)
    .values([
      ...EXPENSE_SEED_KEYS.map((k) => row(k, 'expense')),
      ...INCOME_SEED_KEYS.map((k) => row(k, 'income')),
    ])
    .run();
}
