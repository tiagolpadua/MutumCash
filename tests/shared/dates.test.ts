import { describe, expect, it } from 'vitest';
import {
  addMonths,
  currentMonth,
  isoToLocalDate,
  isValidISODate,
  isValidMonth,
  monthBounds,
  monthOf,
  monthToLocalDate,
  todayISO,
} from '@shared/dates';
import { AppError } from '@shared/errors';

describe('dates', () => {
  it('todayISO usa a data local', () => {
    expect(todayISO(new Date(2026, 11, 8, 23, 30))).toBe('2026-12-08');
    expect(todayISO(new Date(2026, 0, 5, 0, 0))).toBe('2026-01-05');
  });

  it('currentMonth usa o mês local', () => {
    expect(currentMonth(new Date(2026, 11, 31, 23, 59))).toBe('2026-12');
  });

  it('isValidISODate', () => {
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2024-02-29')).toBe(true);
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('26-1-5')).toBe(false);
  });

  it('isValidMonth', () => {
    expect(isValidMonth('2026-13')).toBe(false);
    expect(isValidMonth('2026-00')).toBe(false);
    expect(isValidMonth('2026-12')).toBe(true);
  });

  it('monthBounds', () => {
    expect(monthBounds('2026-02')).toEqual({
      first: '2026-02-01',
      last: '2026-02-28',
    });
    expect(monthBounds('2024-02').last).toBe('2024-02-29');
    expect(monthBounds('2026-12').last).toBe('2026-12-31');
  });

  it('addMonths', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-05', 24)).toBe('2028-05');
  });

  it('monthOf', () => {
    expect(monthOf('2026-12-08')).toBe('2026-12');
  });

  it('isoToLocalDate monta a data no fuso local', () => {
    const d = isoToLocalDate('2026-03-09');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([
      2026, 2, 9, 0,
    ]);
  });

  it('monthToLocalDate aponta para o dia 1º', () => {
    const d = monthToLocalDate('2026-12');
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 1]);
  });
});

describe('AppError', () => {
  it('mantém instanceof e expõe code', () => {
    const e = new AppError('NOT_FOUND', 'Conta não encontrada');
    expect(e).toBeInstanceOf(AppError);
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('NOT_FOUND');
    expect(e.message).toBe('Conta não encontrada');
    expect(e.name).toBe('AppError');
  });
});
