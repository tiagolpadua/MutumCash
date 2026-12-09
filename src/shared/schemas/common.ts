import { z } from 'zod';
import { isValidISODate, isValidMonth } from '../dates';
import { MAX_MINOR } from '../money';

export const idSchema = z
  .number({ error: 'validation.invalidId' })
  .int('validation.invalidId')
  .positive('validation.invalidId');

export const isoDateSchema = z
  .string({ error: 'validation.invalidDate' })
  .refine(isValidISODate, 'validation.invalidDate');

export const monthSchema = z
  .string({ error: 'validation.invalidMonth' })
  .refine(isValidMonth, 'validation.invalidMonth');

export const nonEmptyText = (max: number) =>
  z
    .string({ error: 'validation.required' })
    .trim()
    .min(1, 'validation.required')
    .max(max, 'validation.tooLong');

export const amountMinorSchema = z
  .number({ error: 'validation.invalidAmount' })
  .int('validation.invalidAmount')
  .min(1, 'validation.invalidAmount')
  .max(MAX_MINOR, 'validation.amountRange');

export const balanceMinorSchema = z
  .number({ error: 'validation.invalidAmount' })
  .int('validation.invalidAmount')
  .min(-MAX_MINOR, 'validation.amountRange')
  .max(MAX_MINOR, 'validation.amountRange');
