import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { accounts, categories, transactions } from '../db/schema';
import { AppError } from '@shared/errors';
import { monthBounds } from '@shared/dates';
import type { OpParsed } from '@shared/api';
import type { Transaction, TransactionRow } from '@shared/schemas/transaction';
import { getAccountOrThrow, nowIso } from './accounts';
import { getCategoryOrThrow } from './categories';

const txColumns = {
  id: transactions.id,
  kind: transactions.kind,
  description: transactions.description,
  amountCents: transactions.amountCents,
  date: transactions.date,
  paid: transactions.paid,
  accountId: transactions.accountId,
  invoiceId: transactions.invoiceId,
  categoryId: transactions.categoryId,
  notes: transactions.notes,
  createdAt: transactions.createdAt,
  updatedAt: transactions.updatedAt,
};

function getTransactionOrThrow(db: Db, id: number): Transaction {
  const row = db
    .select(txColumns)
    .from(transactions)
    .where(eq(transactions.id, id))
    .get();
  if (!row) throw new AppError('NOT_FOUND', 'Lançamento não encontrado');
  return row;
}

function assertCategoryMatches(
  db: Db,
  categoryId: number | null,
  kind: 'income' | 'expense',
): void {
  if (categoryId === null) return;
  const category = getCategoryOrThrow(db, categoryId);
  if (category.kind !== kind) {
    throw new AppError(
      'VALIDATION',
      'A categoria não corresponde ao tipo do lançamento',
    );
  }
}

export function listTransactions(
  db: Db,
  input: { month: string; accountId?: number },
): TransactionRow[] {
  const { first, last } = monthBounds(input.month);
  const conditions = [
    gte(transactions.date, first),
    lte(transactions.date, last),
  ];
  if (input.accountId !== undefined) {
    conditions.push(eq(transactions.accountId, input.accountId));
  }
  return db
    .select({
      ...txColumns,
      accountName: accounts.name,
      accountArchived: sql<boolean>`coalesce(${accounts.archived}, 0)`.mapWith(
        Boolean,
      ),
      categoryName: categories.name,
    })
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(and(...conditions))
    .orderBy(desc(transactions.date), desc(transactions.id))
    .all();
}

export function createTransaction(
  db: Db,
  input: OpParsed<'transactions.create'>,
): Transaction {
  const account = getAccountOrThrow(db, input.accountId);
  if (account.archived) {
    throw new AppError('VALIDATION', 'Esta conta está arquivada');
  }
  assertCategoryMatches(db, input.categoryId ?? null, input.kind);
  return db
    .insert(transactions)
    .values({
      kind: input.kind,
      description: input.description,
      amountCents: input.amountCents,
      date: input.date,
      paid: input.paid,
      accountId: input.accountId,
      categoryId: input.categoryId ?? null,
      notes: input.notes ?? null,
    })
    .returning(txColumns)
    .get();
}

export function updateTransaction(
  db: Db,
  input: OpParsed<'transactions.update'>,
): Transaction {
  const existing = getTransactionOrThrow(db, input.id);
  const { id, ...fields } = input;
  const accountId = fields.accountId ?? existing.accountId;
  if (accountId !== null) {
    const account = getAccountOrThrow(db, accountId);
    if (account.archived && accountId !== existing.accountId) {
      throw new AppError('VALIDATION', 'Esta conta está arquivada');
    }
  }
  const kind = fields.kind ?? existing.kind;
  const categoryId =
    fields.categoryId === undefined ? existing.categoryId : fields.categoryId;
  assertCategoryMatches(db, categoryId, kind);
  const set = Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined),
  );
  return db
    .update(transactions)
    .set({ ...set, updatedAt: nowIso })
    .where(eq(transactions.id, id))
    .returning(txColumns)
    .get();
}

export function toggleTransactionPaid(
  db: Db,
  input: { id: number },
): Transaction {
  const existing = getTransactionOrThrow(db, input.id);
  return db
    .update(transactions)
    .set({ paid: !existing.paid, updatedAt: nowIso })
    .where(eq(transactions.id, input.id))
    .returning(txColumns)
    .get();
}

export function deleteTransaction(db: Db, input: { id: number }): null {
  getTransactionOrThrow(db, input.id);
  db.delete(transactions).where(eq(transactions.id, input.id)).run();
  return null;
}
