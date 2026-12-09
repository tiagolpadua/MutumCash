import { z } from 'zod';
import { balanceCentsSchema, idSchema, nonEmptyText } from './common';

export const accountTypeSchema = z.enum(
  ['checking', 'savings', 'wallet', 'investment', 'other'],
  { error: 'Tipo de conta inválido' },
);
export type AccountType = z.infer<typeof accountTypeSchema>;

const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida; use o formato #RRGGBB');

const accountFields = {
  name: nonEmptyText(80).describe('nome da conta'),
  type: accountTypeSchema.describe(
    'tipo: checking (corrente), savings (poupança), wallet (carteira), investment (investimento) ou other',
  ),
  initialBalanceCents: balanceCentsSchema.describe(
    'saldo inicial em centavos; pode ser negativo (cheque especial)',
  ),
  color: colorSchema.optional().describe('cor opcional em hex #RRGGBB'),
};

export const accountCreateSchema = z.object(accountFields);

export const accountUpdateSchema = z.object({
  id: idSchema,
  ...accountCreateSchema.partial().shape,
});

export interface Account {
  id: number;
  name: string;
  type: AccountType;
  initialBalanceCents: number;
  color: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccountWithBalance extends Account {
  currentBalanceCents: number;
}
