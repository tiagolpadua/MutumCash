import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formattingLocale,
  SUPPORTED_LANGUAGES,
  type Language,
} from '@shared/i18n';
import { formatMoney, isSupportedCurrency } from '@shared/money';
import { defaultCurrencyForRegion, REGIONS } from '@shared/regions';
import {
  SearchSelect,
  type SearchSelectOption,
} from '@renderer/components/SearchSelect';
import { Label } from '@renderer/components/ui/label';

export interface SettingsValue {
  language: Language;
  region: string;
  currency: string;
}

interface SettingsFieldsProps {
  value: SettingsValue;
  onChange: (value: SettingsValue) => void;
  /** Welcome only: picking a country also picks its default currency. */
  syncCurrencyWithRegion?: boolean;
}

/** Display name for a code; the code itself when Intl cannot name it. */
export function displayName(
  names: Intl.DisplayNames | null,
  code: string,
): string {
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
}

function makeNames(
  language: string,
  type: 'region' | 'currency',
): Intl.DisplayNames | null {
  try {
    return new Intl.DisplayNames([language], { type });
  } catch {
    return null;
  }
}

function currencyCodes(): string[] {
  try {
    return Intl.supportedValuesOf('currency').filter(isSupportedCurrency);
  } catch {
    return ['USD', 'EUR', 'BRL'];
  }
}

export function SettingsFields({
  value,
  onChange,
  syncCurrencyWithRegion = false,
}: SettingsFieldsProps): React.JSX.Element {
  const { t } = useTranslation();
  const { language, region, currency } = value;

  const languageOptions = useMemo<SearchSelectOption[]>(
    () => SUPPORTED_LANGUAGES.map((l) => ({ value: l.code, label: l.name })),
    [],
  );
  const regionOptions = useMemo<SearchSelectOption[]>(() => {
    const names = makeNames(language, 'region');
    return REGIONS.map((code) => ({
      value: code,
      label: displayName(names, code),
    })).toSorted((a, b) => a.label.localeCompare(b.label, language));
  }, [language]);
  const currencyOptions = useMemo<SearchSelectOption[]>(() => {
    const names = makeNames(language, 'currency');
    const codes = currencyCodes();
    if (!codes.includes(currency)) codes.push(currency);
    return codes.map((code) => ({
      value: code,
      label: `${code} — ${displayName(names, code)}`,
    }));
  }, [language, currency]);

  const example = formatMoney(123456, {
    currency,
    locale: formattingLocale(language, region),
  });
  const common = {
    placeholder: t('settings.searchPlaceholder'),
    emptyText: t('settings.noResults'),
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="settings-language">{t('settings.language')}</Label>
        <SearchSelect
          id="settings-language"
          value={language}
          onChange={(v) => onChange({ ...value, language: v as Language })}
          options={languageOptions}
          {...common}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="settings-country">{t('settings.country')}</Label>
        <SearchSelect
          id="settings-country"
          value={region}
          onChange={(v) =>
            onChange({
              ...value,
              region: v,
              ...(syncCurrencyWithRegion
                ? { currency: defaultCurrencyForRegion(v) }
                : {}),
            })
          }
          options={regionOptions}
          {...common}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="settings-currency">{t('settings.currency')}</Label>
        <SearchSelect
          id="settings-currency"
          value={currency}
          onChange={(v) => onChange({ ...value, currency: v })}
          options={currencyOptions}
          {...common}
        />
        <p className="text-sm text-muted-foreground">
          {t('settings.example', { amount: example })}
        </p>
      </div>
    </div>
  );
}
