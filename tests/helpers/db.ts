import { openDb, type Db } from '@core/db/client';
import { transactions } from '@core/db/schema';
import { initializeSettings } from '@core/services/settings';

/** Empty, un-onboarded database (no settings, no categories). */
export function createEmptyDb(): Db {
  return openDb(':memory:', 'drizzle');
}

/** Onboarded as pt-BR / BR / BRL with the 12 default categories. */
export function createTestDb(): Db {
  const db = createEmptyDb();
  initializeSettings(db, { language: 'pt-BR', region: 'BR', currency: 'BRL' });
  return db;
}

export function insertTx(
  db: Db,
  p: {
    accountId: number;
    kind: 'income' | 'expense';
    amountMinor: number;
    date: string;
    paid?: boolean;
    description?: string;
    categoryId?: number | null;
    notes?: string | null;
  },
): number {
  const row = db
    .insert(transactions)
    .values({
      kind: p.kind,
      description: p.description ?? 'x',
      amountMinor: p.amountMinor,
      date: p.date,
      paid: p.paid ?? false,
      accountId: p.accountId,
      categoryId: p.categoryId ?? null,
      notes: p.notes ?? null,
    })
    .returning({ id: transactions.id })
    .get();
  return row.id;
}
