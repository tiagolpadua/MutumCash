import { createInstance, type i18n } from 'i18next';
import en from './locales/en.json';
import es from './locales/es.json';
import ptBR from './locales/pt-BR.json';

export type Language = 'en' | 'pt-BR' | 'es';

export const SUPPORTED_LANGUAGES: readonly { code: Language; name: string }[] =
  [
    { code: 'en', name: 'English' },
    { code: 'pt-BR', name: 'Português (Brasil)' },
    { code: 'es', name: 'Español' },
  ];

export const resources = {
  en: { translation: en },
  'pt-BR': { translation: ptBR },
  es: { translation: es },
};

export function isLanguage(x: string): x is Language {
  return SUPPORTED_LANGUAGES.some((l) => l.code === x);
}

/** A new, fully initialized i18next instance (independent of the global one). */
export function createI18n(language: Language): i18n {
  const instance = createInstance();
  void instance.init({
    resources,
    lng: language,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return instance;
}

/** First preferred locale tag we support; anything else is English. */
export function matchLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'pt') return 'pt-BR';
    if (base === 'es') return 'es';
    if (base === 'en') return 'en';
  }
  return 'en';
}

/** `<language subtag>-<region>`, e.g. ('pt-BR', 'PT') → 'pt-PT'. */
export function formattingLocale(language: Language, region: string): string {
  return `${language.split('-')[0]}-${region}`;
}
