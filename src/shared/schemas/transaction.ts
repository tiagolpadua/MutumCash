import { z } from 'zod';
import {
  amountCentsSchema,
  idSchema,
  isoDateSchema,
  nonEmptyText,
} from './common';

export const transactionKindSchema = z.enum(['income', 'expense'], {
  error: 'Tipo de lançamento inválido',
});
export type TransactionKind = z.infer<typeof transactionKindSchema>;

export const transactionCreateSchema = z.object({
  kind: transactionKindSchema.describe(
    'income (receita, soma) ou expense (despesa, subtrai)',
  ),
  description: nonEmptyText(200).describe('descrição do lançamento'),
  amountCents: amountCentsSchema.describe(
    'valor em centavos, sempre positivo; o tipo define se soma ou subtrai',
  ),
  date: isoDateSchema.describe('data do lançamento, formato AAAA-MM-DD'),
  paid: z
    .boolean({ error: 'Informe se o lançamento está pago' })
    .describe('true se já foi pago/recebido; false se está pendente'),
  accountId: idSchema.describe('id da conta (não pode estar arquivada)'),
  categoryId: idSchema
    .optional()
    .describe('id da categoria; deve ter o mesmo tipo do lançamento'),
  notes: nonEmptyText(1000).optional().describe('observações livres'),
});

export const transactionUpdateSchema = z.object({
  id: idSchema,
  ...transactionCreateSchema.partial().shape,
  categoryId: idSchema
    .nullable()
    .optional()
    .describe('id da categoria; null remove a categoria'),
  notes: nonEmptyText(1000)
    .nullable()
    .optional()
    .describe('observações; null apaga as observações'),
});

export interface Transaction {
  id: number;
  kind: TransactionKind;
  description: string;
  amountCents: number;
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
  incomeCents: number;
  expenseCents: number;
  resultCents: number;
  totalBalanceCents: number;
  projectedBalanceCents: number;
}
