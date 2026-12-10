import { z } from 'zod';
import {
  accountCreateSchema,
  accountUpdateSchema,
  type Account,
  type AccountWithBalance,
} from './schemas/account';
import type { BackupList, BackupResult } from './schemas/backup';
import { idSchema, monthSchema } from './schemas/common';
import {
  settingsInitializeSchema,
  settingsUpdateSchema,
  type Settings,
} from './schemas/settings';
import {
  summaryGroupBySchema,
  transactionCreateManySchema,
  transactionCreateSchema,
  transactionKindSchema,
  transactionSearchSchema,
  transactionUpdateSchema,
  type Category,
  type CreateManyResult,
  type GroupTotal,
  type MonthSummary,
  type Transaction,
  type TransactionRow,
  type TransactionSearchResult,
} from './schemas/transaction';

export interface OperationDef<I extends z.ZodType, O> {
  description: string;
  input: I;
  readOnly: boolean;
  destructive: boolean;
  readonly __output?: O;
}

export const defineOp =
  <O>() =>
  <I extends z.ZodType>(
    def: Omit<OperationDef<I, O>, '__output'>,
  ): OperationDef<I, O> =>
    def;

const idInput = z.object({ id: idSchema });

export const api = {
  'accounts.list': defineOp<AccountWithBalance[]>()({
    description:
      'Lists accounts with the current balance of each (initial balance + paid income - paid expenses). Archived accounts only appear with includeArchived. Amounts in minor units of the configured currency.',
    input: z.object({
      includeArchived: z
        .boolean()
        .optional()
        .describe('true to include archived accounts; default false'),
    }),
    readOnly: true,
    destructive: false,
  }),
  'accounts.create': defineOp<Account>()({
    description:
      'Creates an account (checking, savings, wallet, investment or other) with an initial balance in minor units of the configured currency, which may be negative. Returns the created account.',
    input: accountCreateSchema,
    readOnly: false,
    destructive: false,
  }),
  'accounts.update': defineOp<Account>()({
    description:
      'Changes the name, type, initial balance or color of an existing account. Send only the fields that change. Returns the updated account.',
    input: accountUpdateSchema,
    readOnly: false,
    destructive: false,
  }),
  'accounts.archive': defineOp<Account>()({
    description:
      'Archives or unarchives an account. An archived account accepts no new transactions and is left out of total balances, but its transactions still exist.',
    input: z.object({
      id: idSchema,
      archived: z.boolean().describe('true to archive; false to unarchive'),
    }),
    readOnly: false,
    destructive: false,
  }),
  'accounts.delete': defineOp<null>()({
    description:
      'Permanently deletes an account. Only allowed when the account has no transactions; otherwise use accounts.archive. Irreversible.',
    input: idInput,
    readOnly: false,
    destructive: true,
  }),
  'categories.list': defineOp<Category[]>()({
    description:
      'Lists the categories available for transactions, optionally filtered by kind (income or expense).',
    input: z.object({
      kind: transactionKindSchema
        .optional()
        .describe('filters by income or expense'),
    }),
    readOnly: true,
    destructive: false,
  }),
  'transactions.list': defineOp<TransactionRow[]>()({
    description:
      'Lists the transactions of a month, newest first, with the account and category names. Can filter by account. Amounts in minor units of the configured currency.',
    input: z.object({
      month: monthSchema.describe('month in the format YYYY-MM'),
      accountId: idSchema.optional().describe('filters by one account'),
    }),
    readOnly: true,
    destructive: false,
  }),
  'transactions.search': defineOp<TransactionSearchResult>()({
    description:
      'Searches transactions across any date range with optional filters (date bounds, account, category, kind, paid status, text in description or notes, and amount bounds), ordered newest first with pagination and total count. Amounts in minor units of the configured currency.',
    input: transactionSearchSchema,
    readOnly: true,
    destructive: false,
  }),
  'transactions.create': defineOp<Transaction>()({
    description:
      'Creates an income or expense transaction in an account. Amounts in minor units of the configured currency, always positive. Returns the created transaction.',
    input: transactionCreateSchema,
    readOnly: false,
    destructive: false,
  }),
  'transactions.createMany': defineOp<CreateManyResult>()({
    description:
      'Creates up to 500 transactions in a single all-or-nothing batch: if any item fails validation or business rules, nothing is written. Set dryRun to true to validate and inspect potential duplicates without writing anything. The duplicates list is advisory only and does not block creation when dryRun is false. Amounts in minor units of the configured currency.',
    input: transactionCreateManySchema,
    readOnly: false,
    destructive: false,
  }),
  'transactions.update': defineOp<Transaction>()({
    description:
      'Changes fields of an existing transaction. Send only what changes; categoryId and notes accept null to clear them. Returns the updated transaction.',
    input: transactionUpdateSchema,
    readOnly: false,
    destructive: false,
  }),
  'transactions.togglePaid': defineOp<Transaction>()({
    description:
      'Toggles a transaction between paid and pending. Returns the updated transaction.',
    input: idInput,
    readOnly: false,
    destructive: false,
  }),
  'transactions.delete': defineOp<null>()({
    description: 'Permanently deletes a transaction. Irreversible.',
    input: idInput,
    readOnly: false,
    destructive: true,
  }),
  'summary.month': defineOp<MonthSummary>()({
    description:
      'Summary of a month: income, expenses and result (income - expenses) for the month, plus the current total balance and the projected balance at the end of the month. Can filter by account. Amounts in minor units of the configured currency.',
    input: z.object({
      month: monthSchema.describe('month in the format YYYY-MM'),
      accountId: idSchema
        .optional()
        .describe('restricts the summary to one account'),
    }),
    readOnly: true,
    destructive: false,
  }),
  'summary.groupBy': defineOp<GroupTotal[]>()({
    description:
      'Totals transactions in a date range grouped by category, month, or account, returning income, expenses, result (income - expenses), and count per group. Groups by month are ordered ascending; groups by category or account are ordered by expenses descending. Empty groups are omitted. Amounts in minor units of the configured currency.',
    input: summaryGroupBySchema,
    readOnly: true,
    destructive: false,
  }),
  'settings.get': defineOp<Settings | null>()({
    description:
      'Returns the app settings (language, region, currency, minorDigits), or null when the app has not been initialized yet.',
    input: z.object({}),
    readOnly: true,
    destructive: false,
  }),
  'settings.initialize': defineOp<Settings>()({
    description:
      'Initializes the settings (language, region, currency) and seeds the default categories in that language. Fails with CONFLICT if already initialized.',
    input: settingsInitializeSchema,
    readOnly: false,
    destructive: false,
  }),
  'settings.update': defineOp<Settings>()({
    description:
      'Changes language, region and/or currency. Changing the currency when accounts exist requires confirmRelabel: true (amounts are NOT converted, only the currency label changes) and is refused when the number of minor digits differs.',
    input: settingsUpdateSchema,
    readOnly: false,
    destructive: true,
  }),
  'backup.create': defineOp<BackupResult>()({
    description:
      "Saves a backup of all data in the open data folder as a .zip in the user's backup folder and returns its path. Does not change any data. Restoring is only possible from the app.",
    input: z.object({}),
    readOnly: false,
    destructive: false,
  }),
  'backup.list': defineOp<BackupList>()({
    description:
      "Lists the backups of the open data folder in the user's backup folder, newest first, with kind (manual, auto, pre-restore), creation time and size.",
    input: z.object({}),
    readOnly: true,
    destructive: false,
  }),
} as const;

export type OpName = keyof typeof api;
export type OpInput<K extends OpName> = z.input<(typeof api)[K]['input']>;
export type OpParsed<K extends OpName> = z.output<(typeof api)[K]['input']>;
export type OpOutput<K extends OpName> = Exclude<
  (typeof api)[K]['__output'],
  undefined
>;
