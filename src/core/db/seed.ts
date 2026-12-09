import { categories } from './schema';
import type { Db } from './client';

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

export function seedCategories(db: Db): void {
  if (db.select().from(categories).limit(1).all().length > 0) return;
  db.insert(categories)
    .values([
      ...EXPENSE.map((name) => ({ name, kind: 'expense' as const })),
      ...INCOME.map((name) => ({ name, kind: 'income' as const })),
    ])
    .run();
}
