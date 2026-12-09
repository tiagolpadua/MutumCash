import { z } from 'zod';
import { SUPPORTED_LANGUAGES, type Language } from '../i18n';
import { isSupportedCurrency } from '../money';
import { isRegion } from '../regions';

export const languageSchema = z.enum(
  SUPPORTED_LANGUAGES.map((l) => l.code) as [Language, ...Language[]],
  { error: 'validation.invalidLanguage' },
);

export const regionSchema = z
  .string({ error: 'validation.invalidRegion' })
  .refine(isRegion, 'validation.invalidRegion');

export const currencySchema = z
  .string({ error: 'validation.invalidCurrency' })
  .refine(isSupportedCurrency, 'validation.invalidCurrency');

export const settingsInitializeSchema = z.object({
  language: languageSchema.describe(
    `UI language: ${SUPPORTED_LANGUAGES.map((l) => l.code).join(', ')}`,
  ),
  region: regionSchema.describe('ISO 3166-1 alpha-2 country code, e.g. BR'),
  currency: currencySchema.describe(
    'ISO 4217 currency code with 0, 2 or 3 minor digits, e.g. BRL',
  ),
});

export const settingsUpdateSchema = z.object({
  language: languageSchema.optional().describe('new UI language'),
  region: regionSchema.optional().describe('new ISO 3166-1 alpha-2 country'),
  currency: currencySchema.optional().describe('new ISO 4217 currency code'),
  confirmRelabel: z
    .boolean()
    .optional()
    .describe(
      'must be true to change the currency when accounts exist: amounts are NOT converted, only the currency label changes',
    ),
});

export interface Settings {
  language: Language;
  region: string;
  currency: string;
  minorDigits: 0 | 2 | 3;
}
