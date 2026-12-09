import { describe, expect, it } from 'vitest';
import {
  MAX_MINOR,
  digitsToMinor,
  formatMoney,
  isSupportedCurrency,
  minorDigits,
  minorToDigits,
} from '@shared/money';

const brl = { currency: 'BRL', locale: 'pt-BR' };

describe('formatMoney', () => {
  it('formats per currency and locale', () => {
    expect(formatMoney(123456, brl)).toBe('R$ 1.234,56');
    expect(formatMoney(-123456, brl)).toBe('-R$ 1.234,56');
    expect(formatMoney(MAX_MINOR, brl)).toBe('R$ 999.999.999,99');
    expect(formatMoney(123456, { currency: 'USD', locale: 'en-US' })).toBe(
      '$1,234.56',
    );
    expect(formatMoney(-123456, { currency: 'EUR', locale: 'es-ES' })).toBe(
      '-1234,56 €',
    );
  });

  it('handles 0 and 3 minor digits', () => {
    expect(formatMoney(1234, { currency: 'JPY', locale: 'ja-JP' })).toMatch(
      /^[¥￥]1,234$/,
    );
    expect(
      formatMoney(1234567, { currency: 'KWD', locale: 'en-KW' }),
    ).toContain('1,234.567');
  });

  it('never prints negative zero', () => {
    expect(formatMoney(-0, { currency: 'USD', locale: 'en-US' })).toBe('$0.00');
    expect(formatMoney(0, brl)).toBe('R$ 0,00');
  });
});

describe('minorDigits / isSupportedCurrency', () => {
  it('reads the currency exponent', () => {
    expect(minorDigits('JPY')).toBe(0);
    expect(minorDigits('BRL')).toBe(2);
    expect(minorDigits('KWD')).toBe(3);
  });

  it('rejects bad codes', () => {
    expect(() => minorDigits('XXX1')).toThrow('Unsupported currency');
    expect(() => minorDigits('brl')).toThrow('Unsupported currency');
    expect(() => minorDigits('CLF')).toThrow('Unsupported currency'); // 4 minor digits
    expect(isSupportedCurrency('BRL')).toBe(true);
    expect(isSupportedCurrency('CLF')).toBe(false);
    expect(isSupportedCurrency('')).toBe(false);
  });
});

describe('digitsToMinor', () => {
  it('only counts digits', () => {
    expect(digitsToMinor('1')).toBe(1);
    expect(digitsToMinor('R$ 12,34')).toBe(1234);
    expect(digitsToMinor('')).toBe(0);
  });

  it('applies the negative sign', () => {
    expect(digitsToMinor('1234', { negative: true })).toBe(-1234);
    expect(digitsToMinor('', { negative: true })).toBe(0);
  });

  it('saturates at MAX_MINOR', () => {
    expect(digitsToMinor('9'.repeat(20))).toBe(MAX_MINOR);
    expect(digitsToMinor('9'.repeat(20), { negative: true })).toBe(-MAX_MINOR);
  });
});

describe('minorToDigits', () => {
  it('returns the absolute value as digits', () => {
    expect(minorToDigits(1234)).toBe('1234');
    expect(minorToDigits(-1234)).toBe('1234');
    expect(minorToDigits(0)).toBe('0');
  });
});
