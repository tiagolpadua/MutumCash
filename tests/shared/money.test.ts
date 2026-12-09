import { describe, expect, it } from 'vitest';
import {
  MAX_CENTS,
  centsToDigits,
  digitsToCents,
  formatCents,
} from '@shared/money';

describe('formatCents', () => {
  it('formata valores em reais', () => {
    expect(formatCents(123456)).toBe('R$ 1.234,56');
    expect(formatCents(-123456)).toBe('-R$ 1.234,56');
    expect(formatCents(0)).toBe('R$ 0,00');
    expect(formatCents(MAX_CENTS)).toBe('R$ 999.999.999,99');
  });
});

describe('digitsToCents', () => {
  it('considera apenas dígitos', () => {
    expect(digitsToCents('1')).toBe(1);
    expect(digitsToCents('1234')).toBe(1234);
    expect(digitsToCents('R$ 12,34')).toBe(1234);
    expect(digitsToCents('')).toBe(0);
  });

  it('aplica sinal negativo', () => {
    expect(digitsToCents('1234', true)).toBe(-1234);
    expect(digitsToCents('', true)).toBe(0);
  });

  it('satura em MAX_CENTS', () => {
    expect(digitsToCents('9'.repeat(20))).toBe(MAX_CENTS);
    expect(digitsToCents('9'.repeat(20), true)).toBe(-MAX_CENTS);
  });
});

describe('centsToDigits', () => {
  it('devolve o valor absoluto como dígitos', () => {
    expect(centsToDigits(1234)).toBe('1234');
    expect(centsToDigits(-1234)).toBe('1234');
    expect(centsToDigits(0)).toBe('0');
  });
});
