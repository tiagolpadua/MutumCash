import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { categories } from '../db/schema';
import type { Language } from '@shared/i18n';
import { AppError } from '@shared/errors';
import type { Category } from '@shared/schemas/transaction';
import { getI18n } from '../i18n';
import { getSettings } from './settings';

/** Translated name for default categories (non-null seedKey), else as stored. */
export function displayName(
  language: Language | undefined,
  name: string,
  seedKey: string | null,
): string {
  if (!language || !seedKey) return name;
  return getI18n(language).t(`categories.${seedKey}` as never, {
    defaultValue: name,
  }) as string;
}

const columns = {
  id: categories.id,
  name: categories.name,
  kind: categories.kind,
  parentId: categories.parentId,
  color: categories.color,
  icon: categories.icon,
};
const listColumns = { ...columns, seedKey: categories.seedKey };

export function listCategories(
  db: Db,
  input: { kind?: 'income' | 'expense' },
): Category[] {
  const language = getSettings(db)?.language;
  const q = db.select(listColumns).from(categories);
  return (input.kind ? q.where(eq(categories.kind, input.kind)) : q)
    .orderBy(asc(categories.name), asc(categories.id))
    .all()
    .map((c) => ({
      id: c.id,
      name: displayName(language, c.name, c.seedKey),
      kind: c.kind,
      parentId: c.parentId,
      color: c.color,
      icon: c.icon,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}

export function getCategoryOrThrow(db: Db, id: number): Category {
  const row = db
    .select(columns)
    .from(categories)
    .where(eq(categories.id, id))
    .get();
  if (!row) throw new AppError('NOT_FOUND', 'errors.categoryNotFound');
  return row;
}
