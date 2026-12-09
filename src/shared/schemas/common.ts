import { z } from 'zod';
import { isValidISODate, isValidMonth } from '../dates';
import { MAX_CENTS } from '../money';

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

export const amountCentsSchema = z
  .number({ error: 'validation.invalidAmount' })
  .int('validation.invalidAmount')
  .min(1, 'validation.invalidAmount')
  .max(MAX_CENTS, 'validation.amountRange');

export const balanceCentsSchema = z
  .number({ error: 'validation.invalidAmount' })
  .int('validation.invalidAmount')
  .min(-MAX_CENTS, 'validation.amountRange')
  .max(MAX_CENTS, 'validation.amountRange');
