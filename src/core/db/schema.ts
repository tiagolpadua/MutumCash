import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// Money columns keep their legacy SQL names (*_cents) to avoid a migration; the
// TS properties are *Minor (minor units of the configured currency).
const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

const timestamps = {
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
};

export const accounts = sqliteTable('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  type: text('type', {
    enum: ['checking', 'savings', 'wallet', 'investment', 'other'],
  }).notNull(),
  initialBalanceMinor: integer('initial_balance_cents').notNull().default(0),
  color: text('color'),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  ...timestamps,
});

export const categories = sqliteTable('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  // Stable key of a default category (shown translated in the UI language
  // while non-null). Renaming a category must clear it so the user's name sticks.
  seedKey: text('seed_key').unique(),
  kind: text('kind', { enum: ['income', 'expense'] }).notNull(),
  parentId: integer('parent_id').references(
    (): AnySQLiteColumn => categories.id,
  ),
  color: text('color'),
  icon: text('icon'),
  ...timestamps,
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const creditCards = sqliteTable('credit_cards', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  limitMinor: integer('limit_cents').notNull(),
  closingDay: integer('closing_day').notNull(),
  dueDay: integer('due_day').notNull(),
  paymentAccountId: integer('payment_account_id').references(() => accounts.id),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  ...timestamps,
});

export const invoices = sqliteTable('invoices', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creditCardId: integer('credit_card_id')
    .notNull()
    .references(() => creditCards.id),
  referenceMonth: text('reference_month').notNull(),
  closingDate: text('closing_date').notNull(),
  dueDate: text('due_date').notNull(),
  paid: integer('paid', { mode: 'boolean' }).notNull().default(false),
  ...timestamps,
});

export const recurrences = sqliteTable('recurrences', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  frequency: text('frequency', {
    enum: ['monthly', 'weekly', 'yearly'],
  }).notNull(),
  interval: integer('interval').notNull().default(1),
  startDate: text('start_date').notNull(),
  endDate: text('end_date'),
  ...timestamps,
});

export const transfers = sqliteTable('transfers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: text('created_at').notNull().default(nowIso),
});

export const transactions = sqliteTable(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind', { enum: ['income', 'expense'] }).notNull(),
    description: text('description').notNull(),
    amountMinor: integer('amount_cents').notNull(),
    date: text('date').notNull(),
    paid: integer('paid', { mode: 'boolean' }).notNull().default(false),
    accountId: integer('account_id').references(() => accounts.id),
    invoiceId: integer('invoice_id').references(() => invoices.id),
    categoryId: integer('category_id').references(() => categories.id),
    notes: text('notes'),
    installmentGroupId: text('installment_group_id'),
    installmentNumber: integer('installment_number'),
    installmentTotal: integer('installment_total'),
    recurrenceId: integer('recurrence_id').references(() => recurrences.id),
    transferId: integer('transfer_id').references(() => transfers.id),
    ...timestamps,
  },
  (t) => [
    check(
      'transactions_account_xor_invoice',
      sql`(${t.accountId} IS NULL) <> (${t.invoiceId} IS NULL)`,
    ),
    check('transactions_amount_positive', sql`${t.amountMinor} > 0`),
    index('transactions_account_date_idx').on(t.accountId, t.date),
    index('transactions_date_idx').on(t.date),
  ],
);

export const budgets = sqliteTable(
  'budgets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id),
    month: text('month').notNull(),
    limitMinor: integer('limit_cents').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('budgets_category_month_unique').on(t.categoryId, t.month),
  ],
);

export const tags = sqliteTable(
  'tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
  },
  (t) => [uniqueIndex('tags_name_unique').on(t.name)],
);

export const transactionTags = sqliteTable(
  'transaction_tags',
  {
    transactionId: integer('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.transactionId, t.tagId] })],
);
