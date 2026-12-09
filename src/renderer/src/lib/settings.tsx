import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { formattingLocale, type Language } from '@shared/i18n';
import { formatMoney } from '@shared/money';
import type { Settings } from '@shared/schemas/settings';
import { call } from './api';
import { formatDate, formatMonthLabel } from './format';

export function useSettingsQuery() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => call('settings.get', {}),
    staleTime: Infinity,
  });
}

export interface Formatting {
  language: Language;
  region: string;
  currency: string;
  minorDigits: 0 | 2 | 3;
  locale: string;
  formatMoney: (minor: number) => string;
  formatDate: (iso: string) => string;
  formatMonthLabel: (month: string) => string;
}

export function buildFormatting(settings: Settings): Formatting {
  const locale = formattingLocale(settings.language, settings.region);
  const { currency } = settings;
  return {
    ...settings,
    locale,
    formatMoney: (minor) => formatMoney(minor, { currency, locale }),
    formatDate: (iso) => formatDate(iso, locale),
    formatMonthLabel: (month) => formatMonthLabel(month, locale),
  };
}

const FormattingContext = createContext<Formatting | null>(null);

export function SettingsProvider({
  settings,
  children,
}: {
  settings: Settings;
  children: ReactNode;
}): React.JSX.Element {
  const formatting = useMemo(() => buildFormatting(settings), [settings]);
  return (
    <FormattingContext.Provider value={formatting}>
      {children}
    </FormattingContext.Provider>
  );
}

export function useFormatting(): Formatting {
  const formatting = useContext(FormattingContext);
  if (!formatting) {
    throw new Error('useFormatting must be used inside <SettingsProvider>');
  }
  return formatting;
}
