import { z } from 'zod';
import { isValidISODate, isValidMonth } from '../dates';
import { MAX_CENTS } from '../money';

export const idSchema = z
  .number({ error: 'Identificador inválido' })
  .int('Identificador inválido')
  .positive('Identificador inválido');

export const isoDateSchema = z
  .string({ error: 'Data inválida' })
  .refine(isValidISODate, 'Data inválida; use o formato AAAA-MM-DD');

export const monthSchema = z
  .string({ error: 'Mês inválido' })
  .refine(isValidMonth, 'Mês inválido; use o formato AAAA-MM');

export const nonEmptyText = (max: number) =>
  z
    .string({ error: 'Texto obrigatório' })
    .trim()
    .min(1, 'Este campo não pode ficar vazio')
    .max(max, `Use no máximo ${max} caracteres`);

export const amountCentsSchema = z
  .number({ error: 'Valor inválido' })
  .int('O valor deve ser um número inteiro de centavos')
  .min(1, 'O valor deve ser maior que zero')
  .max(MAX_CENTS, 'O valor excede o limite permitido');

export const balanceCentsSchema = z
  .number({ error: 'Valor inválido' })
  .int('O valor deve ser um número inteiro de centavos')
  .min(-MAX_CENTS, 'O valor excede o limite permitido')
  .max(MAX_CENTS, 'O valor excede o limite permitido');
