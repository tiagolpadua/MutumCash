import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { UNICODE_LOWER, type Db } from '../db/client';
import { accounts, categories, transactions } from '../db/schema';
import { AppError } from '@shared/errors';
import { monthBounds } from '@shared/dates';
import type { OpParsed } from '@shared/api';
import type {
  CreateManyResult,
  Transaction,
  TransactionRow,
  TransactionSearchResult,
} from '@shared/schemas/transaction';
import { getAccountOrThrow, nowIso } from './accounts';
import { displayName, getCategoryOrThrow } from './categories';
import { getSettings } from './settings';

// Inside db.transaction the handle has the same query API as Db.
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const txColumns = {
  id: transactions.id,
  kind: transactions.kind,
  description: transactions.description,
  amountMinor: transactions.amountMinor,
  date: transactions.date,
  paid: transactions.paid,
  accountId: transactions.accountId,
  invoiceId: transactions.invoiceId,
  categoryId: transactions.categoryId,
  notes: transactions.notes,
  createdAt: transactions.createdAt,
  updatedAt: transactions.updatedAt,
};

function getTransactionOrThrow(db: Db | Tx, id: number): Transaction {
  const row = db
    .select(txColumns)
    .from(transactions)
    .where(eq(transactions.id, id))
    .get();
  if (!row) throw new AppError('NOT_FOUND', 'errors.transactionNotFound');
  return row;
}

function assertCategoryMatches(
  db: Db | Tx,
  categoryId: number | null,
  kind: 'income' | 'expense',
): void {
  if (categoryId === null) return;
  const category = getCategoryOrThrow(db as unknown as Db, categoryId);
  if (category.kind !== kind) {
    throw new AppError('VALIDATION', 'errors.categoryKindMismatch');
  }
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

function selectTransactionRows(
  db: Db,
  where: SQL | undefined,
  paging?: { limit: number; offset: number },
): TransactionRow[] {
  const language = getSettings(db)?.language;
  const query = db
    .select({
      ...txColumns,
      accountName: accounts.name,
      accountArchived: sql<boolean>`coalesce(${accounts.archived}, 0)`.mapWith(
        Boolean,
      ),
      categoryName: categories.name,
      categorySeedKey: categories.seedKey,
    })
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(where)
    .orderBy(desc(transactions.date), desc(transactions.id));

  const rows = paging
    ? query.limit(paging.limit).offset(paging.offset).all()
    : query.all();

  return rows.map(({ categorySeedKey, ...row }) => {
    if (row.categoryName !== null) {
      row.categoryName = displayName(
        language,
        row.categoryName,
        categorySeedKey,
      );
    }
    return row;
  });
}

export function listTransactions(
  db: Db,
  input: { month: string; accountId?: number },
): TransactionRow[] {
  const { first, last } = monthBounds(input.month);
  const conditions: SQL[] = [
    gte(transactions.date, first),
    lte(transactions.date, last),
  ];
  if (input.accountId !== undefined) {
    conditions.push(eq(transactions.accountId, input.accountId));
  }
  return selectTransactionRows(db, and(...conditions));
}

export function searchTransactions(
  db: Db,
  input: OpParsed<'transactions.search'>,
): TransactionSearchResult {
  const conditions: SQL[] = [];
  if (input.from !== undefined) {
    conditions.push(gte(transactions.date, input.from));
  }
  if (input.to !== undefined) {
    conditions.push(lte(transactions.date, input.to));
  }
  if (input.accountId !== undefined) {
    conditions.push(eq(transactions.accountId, input.accountId));
  }
  if (input.categoryId === null) {
    conditions.push(isNull(transactions.categoryId));
  } else if (input.categoryId !== undefined) {
    conditions.push(eq(transactions.categoryId, input.categoryId));
  }
  if (input.kind !== undefined) {
    conditions.push(eq(transactions.kind, input.kind));
  }
  if (input.paid !== undefined) {
    conditions.push(eq(transactions.paid, input.paid));
  }
  if (input.minMinor !== undefined) {
    conditions.push(gte(transactions.amountMinor, input.minMinor));
  }
  if (input.maxMinor !== undefined) {
    conditions.push(lte(transactions.amountMinor, input.maxMinor));
  }
  if (input.text !== undefined) {
    const pattern = `%${escapeLike(input.text.toLowerCase())}%`;
    conditions.push(
      or(
        sql`${sql.raw(UNICODE_LOWER)}(${transactions.description}) LIKE ${pattern} ESCAPE '\\'`,
        sql`${sql.raw(UNICODE_LOWER)}(coalesce(${transactions.notes}, '')) LIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined;
  // One read transaction so `total` and `items` come from the same snapshot.
  // better-sqlite3 runs everything on one connection, so queries through `db`
  // inside the callback are part of the transaction.
  return db.transaction(() => {
    const totalRow = db
      .select({ total: sql<number>`count(*)` })
      .from(transactions)
      .where(where)
      .get();
    const items = selectTransactionRows(db, where, {
      limit: input.limit,
      offset: input.offset,
    });
    return { items, total: totalRow?.total ?? 0 };
  });
}

function validateTransactionCreate(
  db: Db | Tx,
  input: OpParsed<'transactions.create'>,
): void {
  const account = getAccountOrThrow(db, input.accountId);
  if (account.archived) {
    throw new AppError('VALIDATION', 'errors.accountArchived');
  }
  assertCategoryMatches(db, input.categoryId ?? null, input.kind);
}

function insertTransaction(
  db: Db | Tx,
  input: OpParsed<'transactions.create'>,
): Transaction {
  validateTransactionCreate(db, input);
  return db
    .insert(transactions)
    .values({
      kind: input.kind,
      description: input.description,
      amountMinor: input.amountMinor,
      date: input.date,
      paid: input.paid,
      accountId: input.accountId,
      categoryId: input.categoryId ?? null,
      notes: input.notes ?? null,
    })
    .returning(txColumns)
    .get();
}

export function createTransaction(
  db: Db,
  input: OpParsed<'transactions.create'>,
): Transaction {
  return db.transaction((tx) => insertTransaction(tx, input), {
    behavior: 'immediate',
  });
}

const ITEM_ERROR_FIELDS: Record<string, string> = {
  'errors.accountNotFound': 'accountId',
  'errors.accountArchived': 'accountId',
  'errors.categoryNotFound': 'categoryId',
  'errors.categoryKindMismatch': 'categoryId',
};

/** Runs `fn` for batch item `index`, tagging business-rule errors with it. */
function forItem<T>(index: number, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof AppError) {
      const field = ITEM_ERROR_FIELDS[err.key];
      throw new AppError(err.code, err.key, {
        ...err.params,
        index,
        ...(field ? { field: `items.${index}.${field}` } : {}),
      });
    }
    throw err;
  }
}

function duplicateKey(item: OpParsed<'transactions.create'>): string {
  return `${item.accountId}|${item.kind}|${item.amountMinor}|${item.date}`;
}

export function createManyTransactions(
  db: Db,
  input: OpParsed<'transactions.createMany'>,
): CreateManyResult {
  return db.transaction(
    (tx) => {
      const batchGroups = new Map<string, number[]>();
      for (let i = 0; i < input.items.length; i++) {
        const key = duplicateKey(input.items[i]!);
        const group = batchGroups.get(key);
        if (group) {
          group.push(i);
        } else {
          batchGroups.set(key, [i]);
        }
      }

      const existingByKey = new Map<string, number[]>();
      const duplicates: CreateManyResult['duplicates'] = [];

      for (let i = 0; i < input.items.length; i++) {
        const item = input.items[i]!;
        const key = duplicateKey(item);
        let existingIds = existingByKey.get(key);
        if (!existingIds) {
          existingIds = tx
            .select({ id: transactions.id })
            .from(transactions)
            .where(
              and(
                eq(transactions.accountId, item.accountId),
                eq(transactions.kind, item.kind),
                eq(transactions.amountMinor, item.amountMinor),
                eq(transactions.date, item.date),
              ),
            )
            .orderBy(asc(transactions.id))
            .all()
            .map((row) => row.id);
          existingByKey.set(key, existingIds);
        }
        const batchIndexes = (batchGroups.get(key) ?? []).filter(
          (idx) => idx !== i,
        );
        if (existingIds.length > 0 || batchIndexes.length > 0) {
          duplicates.push({
            index: i,
            existingIds: [...existingIds],
            batchIndexes,
          });
        }
      }

      if (input.dryRun) {
        input.items.forEach((item, i) => {
          forItem(i, () => validateTransactionCreate(tx, item));
        });
        return { created: [], duplicates };
      }

      const created: Transaction[] = [];
      input.items.forEach((item, i) => {
        created.push(forItem(i, () => insertTransaction(tx, item)));
      });
      return { created, duplicates };
    },
    { behavior: 'immediate' },
  );
}

export function updateTransaction(
  db: Db,
  input: OpParsed<'transactions.update'>,
): Transaction {
  return db.transaction(
    (tx) => {
      const existing = getTransactionOrThrow(tx, input.id);
      const { id, ...fields } = input;
      const accountId = fields.accountId ?? existing.accountId;
      if (accountId !== null) {
        const account = getAccountOrThrow(tx, accountId);
        if (account.archived && accountId !== existing.accountId) {
          throw new AppError('VALIDATION', 'errors.accountArchived');
        }
      }
      const kind = fields.kind ?? existing.kind;
      const categoryId =
        fields.categoryId === undefined
          ? existing.categoryId
          : fields.categoryId;
      assertCategoryMatches(tx, categoryId, kind);
      const set = Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined),
      );
      return tx
        .update(transactions)
        .set({ ...set, updatedAt: nowIso })
        .where(eq(transactions.id, id))
        .returning(txColumns)
        .get();
    },
    { behavior: 'immediate' },
  );
}

export function toggleTransactionPaid(
  db: Db,
  input: { id: number },
): Transaction {
  return db.transaction(
    (tx) => {
      const existing = getTransactionOrThrow(tx, input.id);
      return tx
        .update(transactions)
        .set({ paid: !existing.paid, updatedAt: nowIso })
        .where(eq(transactions.id, input.id))
        .returning(txColumns)
        .get();
    },
    { behavior: 'immediate' },
  );
}

export function deleteTransaction(db: Db, input: { id: number }): null {
  return db.transaction(
    (tx) => {
      getTransactionOrThrow(tx, input.id);
      tx.delete(transactions).where(eq(transactions.id, input.id)).run();
      return null;
    },
    { behavior: 'immediate' },
  );
}
