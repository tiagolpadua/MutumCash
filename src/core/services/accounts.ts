import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { accounts, transactions } from '../db/schema';
import { AppError } from '@shared/errors';
import type { OpParsed } from '@shared/api';
import type { Account, AccountWithBalance } from '@shared/schemas/account';

// Inside db.transaction the handle has the same query API as Db.
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Soma com sinal: receita soma, despesa subtrai. Reutilizada pela Task 6. */
export const signedSumSql = sql<number>`sum(case when ${transactions.kind} = 'income' then ${transactions.amountMinor} else -${transactions.amountMinor} end)`;

const accountColumns = {
  id: accounts.id,
  name: accounts.name,
  type: accounts.type,
  initialBalanceMinor: accounts.initialBalanceMinor,
  color: accounts.color,
  archived: accounts.archived,
  createdAt: accounts.createdAt,
  updatedAt: accounts.updatedAt,
};

export const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export function getAccountOrThrow(db: Db | Tx, id: number): Account {
  const row = db
    .select(accountColumns)
    .from(accounts)
    .where(eq(accounts.id, id))
    .get();
  if (!row) throw new AppError('NOT_FOUND', 'errors.accountNotFound');
  return row;
}

export function listAccounts(
  db: Db,
  input: { includeArchived?: boolean },
): AccountWithBalance[] {
  const paidSum = db
    .select({
      accountId: transactions.accountId,
      total: signedSumSql.as('total'),
    })
    .from(transactions)
    .where(eq(transactions.paid, true))
    .groupBy(transactions.accountId)
    .as('paid_sum');

  const q = db
    .select({
      ...accountColumns,
      currentBalanceMinor: sql<number>`${accounts.initialBalanceMinor} + coalesce(${paidSum.total}, 0)`,
    })
    .from(accounts)
    .leftJoin(paidSum, eq(paidSum.accountId, accounts.id));
  return (input.includeArchived ? q : q.where(eq(accounts.archived, false)))
    .orderBy(sql`${accounts.name} collate nocase`, asc(accounts.id))
    .all();
}

export function createAccount(
  db: Db,
  input: OpParsed<'accounts.create'>,
): Account {
  return db
    .insert(accounts)
    .values({
      name: input.name,
      type: input.type,
      initialBalanceMinor: input.initialBalanceMinor,
      color: input.color ?? null,
    })
    .returning(accountColumns)
    .get();
}

export function updateAccount(
  db: Db,
  input: OpParsed<'accounts.update'>,
): Account {
  return db.transaction(
    (tx) => {
      getAccountOrThrow(tx, input.id);
      const { id, ...fields } = input;
      const set = Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined),
      );
      return tx
        .update(accounts)
        .set({ ...set, updatedAt: nowIso })
        .where(eq(accounts.id, id))
        .returning(accountColumns)
        .get();
    },
    { behavior: 'immediate' },
  );
}

export function setAccountArchived(
  db: Db,
  input: { id: number; archived: boolean },
): Account {
  return db.transaction(
    (tx) => {
      getAccountOrThrow(tx, input.id);
      return tx
        .update(accounts)
        .set({ archived: input.archived, updatedAt: nowIso })
        .where(eq(accounts.id, input.id))
        .returning(accountColumns)
        .get();
    },
    { behavior: 'immediate' },
  );
}

export function deleteAccount(db: Db, input: { id: number }): null {
  return db.transaction(
    (tx) => {
      getAccountOrThrow(tx, input.id);
      const used = tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.accountId, input.id)))
        .limit(1)
        .get();
      if (used) {
        throw new AppError('CONFLICT', 'errors.accountHasTransactions');
      }
      tx.delete(accounts).where(eq(accounts.id, input.id)).run();
      return null;
    },
    { behavior: 'immediate' },
  );
}
