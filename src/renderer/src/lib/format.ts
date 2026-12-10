// react-day-picker's locales extend date-fns's with the Calendar's aria labels.
import { enUS, es, ptBR } from 'react-day-picker/locale';
import type { Locale } from 'date-fns';
import type { Language } from '@shared/i18n';
import { isoToLocalDate, monthToLocalDate } from '@shared/dates';

/** '2026-12-08' → '08/12/2026' (pt-BR). Built from parts, never parsed as UTC. */
export function formatDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'short' }).format(
    isoToLocalDate(iso),
  );
}

/** '2026-12' → 'dezembro de 2026' (pt-BR). */
export function formatMonthLabel(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
  }).format(monthToLocalDate(month));
}

/** ISO timestamp → locale medium date + short time. Falls back to raw string on invalid input. */
export function formatDateTime(isoTimestamp: string, locale: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

/** Formats a byte count using Intl unit formatting (B / KB / MB / GB). */
export function formatBytes(bytes: number, locale: string): string {
  const units: Array<{ threshold: number; unit: string; divisor: number }> = [
    { threshold: 1024, unit: 'byte', divisor: 1 },
    { threshold: 1024 * 1024, unit: 'kilobyte', divisor: 1024 },
    { threshold: 1024 * 1024 * 1024, unit: 'megabyte', divisor: 1024 * 1024 },
  ];
  for (const { threshold, unit, divisor } of units) {
    if (bytes < threshold) {
      return new Intl.NumberFormat(locale, {
        style: 'unit',
        unit,
        maximumFractionDigits: divisor === 1 ? 0 : 1,
      }).format(bytes / divisor);
    }
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'gigabyte',
    maximumFractionDigits: 1,
  }).format(bytes / (1024 * 1024 * 1024));
}

const DATE_FNS_LOCALES: Record<Language, Locale> = {
  en: enUS,
  'pt-BR': ptBR,
  es,
};

/** Typed as Record<Language, Locale>: a missing mapping fails typecheck. */
export function dateFnsLocale(language: Language): Locale {
  return DATE_FNS_LOCALES[language];
}

const SUNDAY_REGIONS = new Set(['US', 'BR', 'MX', 'CA', 'JP']);

type WeekInfo = { firstDay: number };

/** 0 = Sunday, 1 = Monday. Uses Intl week info when the runtime has it. */
export function weekStartsOn(region: string): 0 | 1 {
  try {
    const locale = new Intl.Locale(`und-${region}`) as Intl.Locale & {
      getWeekInfo?: () => WeekInfo;
      weekInfo?: WeekInfo;
    };
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    if (info) return info.firstDay === 7 ? 0 : 1;
  } catch {
    // fall through to the static table
  }
  return SUNDAY_REGIONS.has(region) ? 0 : 1;
}
