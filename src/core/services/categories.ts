import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { categories } from '../db/schema';
import { AppError } from '@shared/errors';
import type { Category } from '@shared/schemas/transaction';

const columns = {
  id: categories.id,
  name: categories.name,
  kind: categories.kind,
  parentId: categories.parentId,
  color: categories.color,
  icon: categories.icon,
};

export function listCategories(
  db: Db,
  input: { kind?: 'income' | 'expense' },
): Category[] {
  const q = db.select(columns).from(categories);
  return (input.kind ? q.where(eq(categories.kind, input.kind)) : q)
    .orderBy(asc(categories.name), asc(categories.id))
    .all();
}

export function getCategoryOrThrow(db: Db, id: number): Category {
  const row = db
    .select(columns)
    .from(categories)
    .where(eq(categories.id, id))
    .get();
  if (!row) throw new AppError('NOT_FOUND', 'Categoria não encontrada');
  return row;
}
