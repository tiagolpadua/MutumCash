import { describe, expect, it } from 'vitest';
import {
  accountTypeLabel,
  formatDateBR,
  formatMonthLabel,
} from '@renderer/lib/format';

describe('format', () => {
  it('formatMonthLabel', () => {
    expect(formatMonthLabel('2026-12')).toBe('dezembro de 2026');
    expect(formatMonthLabel('2027-01')).toBe('janeiro de 2027');
  });

  it('formatDateBR não sofre com fuso (sem parse em UTC)', () => {
    expect(formatDateBR('2026-12-08')).toBe('08/12/2026');
    expect(formatDateBR('2026-01-01')).toBe('01/01/2026');
  });

  it('accountTypeLabel traduz e devolve o próprio tipo se desconhecido', () => {
    expect(accountTypeLabel('checking')).toBe('Conta corrente');
    expect(accountTypeLabel('wallet')).toBe('Carteira');
    expect(accountTypeLabel('xyz')).toBe('xyz');
  });
});
