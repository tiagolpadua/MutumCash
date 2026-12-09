import type { i18n } from 'i18next';
import { createI18n, type Language } from '@shared/i18n';

const cache = new Map<Language, i18n>();

/** One shared i18n instance per language. */
export function getI18n(language: Language): i18n {
  let instance = cache.get(language);
  if (!instance) {
    instance = createI18n(language);
    cache.set(language, instance);
  }
  return instance;
}
