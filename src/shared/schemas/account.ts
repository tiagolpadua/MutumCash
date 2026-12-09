import { z } from 'zod';
import { balanceMinorSchema, idSchema, nonEmptyText } from './common';

export const accountTypeSchema = z.enum(
  ['checking', 'savings', 'wallet', 'investment', 'other'],
  { error: 'validation.invalidField' },
);
export type AccountType = z.infer<typeof accountTypeSchema>;

const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'validation.invalidColor');

const accountFields = {
  name: nonEmptyText(80).describe('account name'),
  type: accountTypeSchema.describe(
    'type: checking, savings, wallet, investment or other',
  ),
  initialBalanceMinor: balanceMinorSchema.describe(
    'initial balance in minor units of the configured currency; may be negative (overdraft)',
  ),
  color: colorSchema.optional().describe('optional color as hex #RRGGBB'),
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
  initialBalanceMinor: number;
  color: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccountWithBalance extends Account {
  currentBalanceMinor: number;
}
