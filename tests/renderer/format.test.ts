import { enUS, es, ptBR } from 'react-day-picker/locale';
import { describe, expect, it } from 'vitest';
import {
  dateFnsLocale,
  formatDate,
  formatMonthLabel,
  weekStartsOn,
} from '@renderer/lib/format';

describe('format', () => {
  it('formatMonthLabel', () => {
    expect(formatMonthLabel('2026-12', 'pt-BR')).toBe('dezembro de 2026');
    expect(formatMonthLabel('2026-12', 'es-MX')).toBe('diciembre de 2026');
    expect(formatMonthLabel('2026-12', 'en-US')).toBe('December 2026');
  });

  it('formatDate não sofre com fuso (sem parse em UTC)', () => {
    expect(formatDate('2026-12-08', 'pt-BR')).toBe('08/12/2026');
    expect(formatDate('2026-12-08', 'en-US')).toBe('12/8/26');
    expect(formatDate('2026-01-01', 'pt-BR')).toBe('01/01/2026');
  });

  it('dateFnsLocale', () => {
    expect(dateFnsLocale('en')).toBe(enUS);
    expect(dateFnsLocale('pt-BR')).toBe(ptBR);
    expect(dateFnsLocale('es')).toBe(es);
    // Calendar aria labels come from react-day-picker's locale extension.
    const pt = dateFnsLocale('pt-BR') as { labels?: Record<string, unknown> };
    expect(pt.labels).toBeDefined();
  });

  it('weekStartsOn', () => {
    expect(weekStartsOn('BR')).toBe(0);
    expect(weekStartsOn('US')).toBe(0);
    expect(weekStartsOn('DE')).toBe(1);
    expect(weekStartsOn('not a region')).toBe(1);
  });
});
