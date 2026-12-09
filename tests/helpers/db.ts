import { openDb, type Db } from '@core/db/client';
import { transactions } from '@core/db/schema';

export function createTestDb(): Db {
  return openDb(':memory:', 'drizzle');
}

export function insertTx(
  db: Db,
  p: {
    accountId: number;
    kind: 'income' | 'expense';
    amountCents: number;
    date: string;
    paid?: boolean;
    description?: string;
    categoryId?: number | null;
  },
): number {
  const row = db
    .insert(transactions)
    .values({
      kind: p.kind,
      description: p.description ?? 'x',
      amountCents: p.amountCents,
      date: p.date,
      paid: p.paid ?? false,
      accountId: p.accountId,
      categoryId: p.categoryId ?? null,
    })
    .returning({ id: transactions.id })
    .get();
  return row.id;
}
