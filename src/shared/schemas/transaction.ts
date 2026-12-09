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

export interface TransactionRow extends Transaction {
  accountName: string | null;
  accountArchived: boolean;
  categoryName: string | null;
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
