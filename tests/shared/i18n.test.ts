import { describe, expect, test } from 'vitest';
import {
  createI18n,
  formattingLocale,
  isLanguage,
  matchLanguage,
  SUPPORTED_LANGUAGES,
} from '@shared/i18n';

describe('matchLanguage', () => {
  test('maps preferred languages', () => {
    expect(matchLanguage(['pt-PT'])).toBe('pt-BR');
    expect(matchLanguage(['es-MX', 'en'])).toBe('es');
    expect(matchLanguage(['en-GB'])).toBe('en');
  });
  test('unsupported or empty falls back to en', () => {
    expect(matchLanguage(['zh-CN', 'fr'])).toBe('en');
    expect(matchLanguage([])).toBe('en');
  });
});

test('formattingLocale joins language subtag and region', () => {
  expect(formattingLocale('es', 'MX')).toBe('es-MX');
  expect(formattingLocale('pt-BR', 'PT')).toBe('pt-PT');
  expect(formattingLocale('en', 'BR')).toBe('en-BR');
});

test('isLanguage and registry', () => {
  expect(isLanguage('es')).toBe(true);
  expect(isLanguage('fr')).toBe(false);
  expect(SUPPORTED_LANGUAGES.map((l) => l.code)).toEqual(['en', 'pt-BR', 'es']);
});

describe('createI18n', () => {
  test('translates in the requested language', () => {
    expect(createI18n('es').t('errors.accountArchived')).not.toBe(
      'errors.accountArchived',
    );
    expect(createI18n('pt-BR').t('errors.accountArchived')).toBe(
      'Esta conta está arquivada',
    );
  });
  test('missing key in es falls back to English, never the raw key', () => {
    const i = createI18n('es');
    i.addResource('en', 'translation', 'test.onlyEn', 'Only English');
    expect(i.t('test.onlyEn' as never)).toBe('Only English');
  });
  test('interpolates params without escaping', () => {
    expect(
      createI18n('en').t('errors.unknownOperation', { name: 'x.y' }),
    ).toContain('x.y');
    expect(createI18n('en').t('validation.tooLong', { max: 5 })).toContain('5');
  });
  test('instances are independent', () => {
    expect(createI18n('en').language).toBe('en');
    expect(createI18n('es').language).toBe('es');
  });
});
