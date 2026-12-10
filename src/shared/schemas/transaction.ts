import { z } from 'zod';
import {
  amountMinorSchema,
  idSchema,
  isoDateSchema,
  nonEmptyText,
} from './common';

export const transactionKindSchema = z.enum(['income', 'expense'], {
  error: 'validation.invalidField',
});
export type TransactionKind = z.infer<typeof transactionKindSchema>;

export const transactionCreateSchema = z.object({
  kind: transactionKindSchema.describe(
    'income (adds to the balance) or expense (subtracts from it)',
  ),
  description: nonEmptyText(200).describe('transaction description'),
  amountMinor: amountMinorSchema.describe(
    'amount in minor units of the configured currency, always positive; the kind decides whether it adds or subtracts',
  ),
  date: isoDateSchema.describe('transaction date, format YYYY-MM-DD'),
  paid: z
    .boolean({ error: 'validation.invalidField' })
    .describe('true if already paid/received; false if pending'),
  accountId: idSchema.describe('account id (the account must not be archived)'),
  categoryId: idSchema
    .optional()
    .describe('category id; must have the same kind as the transaction'),
  notes: nonEmptyText(1000).optional().describe('free-form notes'),
});

export const transactionCreateManySchema = z.object({
  items: z
    .array(transactionCreateSchema, { error: 'validation.invalidField' })
    .min(1, 'validation.invalidField')
    .max(500, 'validation.invalidField')
    .describe('transactions to create (1 to 500 items)'),
  dryRun: z
    .boolean({ error: 'validation.invalidField' })
    .describe(
      'when true, validates and checks for duplicates without writing anything; required with no default',
    ),
});

export const transactionUpdateSchema = z.object({
  id: idSchema,
  ...transactionCreateSchema.partial().shape,
  categoryId: idSchema
    .nullable()
    .optional()
    .describe('category id; null removes the category'),
  notes: nonEmptyText(1000)
    .nullable()
    .optional()
    .describe('notes; null clears the notes'),
});

export const transactionSearchSchema = z
  .object({
    from: isoDateSchema
      .optional()
      .describe('start date inclusive, format YYYY-MM-DD'),
    to: isoDateSchema
      .optional()
      .describe('end date inclusive, format YYYY-MM-DD'),
    accountId: idSchema.optional().describe('filters by one account'),
    categoryId: idSchema
      .nullable()
      .optional()
      .describe(
        'filters by one category; null matches transactions without a category',
      ),
    kind: transactionKindSchema
      .optional()
      .describe('filters by income or expense'),
    paid: z
      .boolean({ error: 'validation.invalidField' })
      .optional()
      .describe('filters by paid (true) or pending (false)'),
    text: nonEmptyText(200)
      .optional()
      .describe(
        'case-insensitive substring match against description or notes',
      ),
    minMinor: amountMinorSchema
      .optional()
      .describe(
        'minimum amount inclusive in minor units of the configured currency',
      ),
    maxMinor: amountMinorSchema
      .optional()
      .describe(
        'maximum amount inclusive in minor units of the configured currency',
      ),
    limit: z
      .number({ error: 'validation.invalidField' })
      .int('validation.invalidField')
      .min(1, 'validation.invalidField')
      .max(1000, 'validation.invalidField')
      .default(200)
      .describe('maximum number of items to return (1 to 1000; default 200)'),
    offset: z
      .number({ error: 'validation.invalidField' })
      .int('validation.invalidField')
      .min(0, 'validation.invalidField')
      .default(0)
      .describe('number of items to skip for pagination (default 0)'),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'validation.rangeInverted',
    path: ['to'],
  });

export const summaryGroupBySchema = z
  .object({
    from: isoDateSchema.describe('start date inclusive, format YYYY-MM-DD'),
    to: isoDateSchema.describe('end date inclusive, format YYYY-MM-DD'),
    by: z
      .enum(['category', 'month', 'account'], {
        error: 'validation.invalidField',
      })
      .describe('grouping dimension: category, month, or account'),
    kind: transactionKindSchema
      .optional()
      .describe('filters by income or expense'),
    accountId: idSchema.optional().describe('filters by one account'),
    paid: z
      .boolean({ error: 'validation.invalidField' })
      .optional()
      .describe('filters by paid (true) or pending (false)'),
  })
  .refine((v) => v.from <= v.to, {
    message: 'validation.rangeInverted',
    path: ['to'],
  });

export interface Transaction {
  id: number;
  kind: TransactionKind;
  description: string;
  amountMinor: number;
  date: string;
  paid: boolean;
  accountId: number | null;
  invoiceId: number | null;
  categoryId: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateManyResult {
  created: Transaction[];
  duplicates: Array<{
    index: number;
    existingIds: number[];
    batchIndexes: number[];
  }>;
}

export interface TransactionRow extends Transaction {
  accountName: string | null;
  accountArchived: boolean;
  categoryName: string | null;
}

export interface TransactionSearchResult {
  items: TransactionRow[];
  total: number;
}

export interface Category {
  id: number;
  name: string;
  kind: TransactionKind;
  parentId: number | null;
  color: string | null;
  icon: string | null;
}

export interface MonthSummary {
  incomeMinor: number;
  expenseMinor: number;
  resultMinor: number;
  totalBalanceMinor: number;
  projectedBalanceMinor: number;
}

export interface GroupTotal {
  key: number | string | null;
  label: string | null;
  incomeMinor: number;
  expenseMinor: number;
  resultMinor: number;
  count: number;
}
