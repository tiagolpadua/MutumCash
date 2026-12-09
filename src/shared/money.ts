import { AppError } from './errors';

export const MAX_MINOR = 99_999_999_999;

const ALLOWED_MINOR_DIGITS = new Set([0, 2, 3]);

const invalid = (): AppError =>
  new AppError('VALIDATION', 'validation.invalidCurrency');

/** Number of minor-unit digits of a currency (0, 2 or 3); throws if unsupported. */
export function minorDigits(currency: string): 0 | 2 | 3 {
  if (!/^[A-Z]{3}$/.test(currency)) throw invalid();
  let fraction: number | undefined;
  try {
    fraction = new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits;
  } catch {
    throw invalid();
  }
  if (fraction === undefined || !ALLOWED_MINOR_DIGITS.has(fraction)) {
    throw invalid();
  }
  return fraction as 0 | 2 | 3;
}

export function isSupportedCurrency(code: string): boolean {
  try {
    minorDigits(code);
    return true;
  } catch {
    return false;
  }
}

export interface MoneyFormat {
  currency: string;
  locale: string;
}

/** Formats minor units, e.g. `R$ 1.234,56` (non-breaking spaces become plain spaces). */
export function formatMoney(
  minor: number,
  { currency, locale }: MoneyFormat,
): string {
  const value = minor / 10 ** minorDigits(currency);
  return new Intl.NumberFormat(locale, { style: 'currency', currency })
    .format(Object.is(value, -0) ? 0 : value)
    .replace(/[  ]/g, ' ');
}

/** Only digits count; saturates at MAX_MINOR. */
export function digitsToMinor(
  text: string,
  { negative = false }: { negative?: boolean } = {},
): number {
  const stripped = text.replace(/\D/g, '').replace(/^0+/, '');
  // More than 12 digits always exceeds MAX_MINOR; avoids precision loss.
  const value =
    stripped.length > 12
      ? MAX_MINOR
      : Math.min(Number(stripped || '0'), MAX_MINOR);
  return negative && value !== 0 ? -value : value;
}

/** Absolute value as a digit string, to initialise the MoneyInput. */
export function minorToDigits(minor: number): string {
  return String(Math.abs(Math.trunc(minor)));
}
