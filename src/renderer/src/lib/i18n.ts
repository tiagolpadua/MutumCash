import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { resources, type Language } from '@shared/i18n';

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  initAsync: false,
});

export function setLanguage(language: Language): void {
  if (i18n.language !== language) void i18n.changeLanguage(language);
  document.documentElement.lang = language;
}

/** Translates an error key; undefined when the key does not exist. */
export function translateKey(
  key: string,
  params: Record<string, string | number>,
): string | undefined {
  return i18n.exists(key)
    ? (i18n.t(key as never, params) as string)
    : undefined;
}

export { i18n };
