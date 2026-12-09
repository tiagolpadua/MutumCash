import { enUS, es, ptBR } from 'date-fns/locale';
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

export function dateFnsLocale(language: Language): Locale {
  if (language === 'pt-BR') return ptBR;
  if (language === 'es') return es;
  return enUS;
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

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  checking: 'Conta corrente',
  savings: 'Poupança',
  wallet: 'Carteira',
  investment: 'Investimentos',
  other: 'Outra',
};

export function accountTypeLabel(type: string): string {
  return ACCOUNT_TYPE_LABELS[type] ?? type;
}
