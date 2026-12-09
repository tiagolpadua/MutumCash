import type { TFunction } from 'i18next';
import { createI18n, matchLanguage, type Language } from '@shared/i18n';

export interface MainI18n {
  t: TFunction;
  setLanguage(l: Language): void;
  language(): Language;
}

/** Main-process translator initialized from OS preferred languages and switchable at runtime. */
export function createMainI18n(preferred: readonly string[]): MainI18n {
  let current = matchLanguage(preferred);
  const instance = createI18n(current);
  const t: TFunction = instance.t.bind(instance);

  return {
    t,
    setLanguage(l: Language): void {
      current = l;
      void instance.changeLanguage(l);
    },
    language(): Language {
      return current;
    },
  };
}
