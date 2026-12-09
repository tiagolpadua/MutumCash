import { afterEach, describe, expect, test } from 'vitest';
import { i18n, setLanguage, translateKey } from '@renderer/lib/i18n';

afterEach(() => setLanguage('en'));

describe('renderer i18n', () => {
  test('starts in English and translates keys with params', () => {
    expect(translateKey('errors.accountNotFound', {})).toBe(
      'Account not found',
    );
    expect(translateKey('validation.tooLong', { max: 5 })).toBe(
      'Use at most 5 characters',
    );
  });

  test('setLanguage switches the active language', () => {
    setLanguage('pt-BR');
    expect(i18n.language).toBe('pt-BR');
    expect(translateKey('common.retry', {})).toBe(
      i18n.getFixedT('pt-BR')('common.retry'),
    );
    expect(translateKey('common.retry', {})).not.toBe('Try again');
    expect(document.documentElement.lang).toBe('pt-BR');
    setLanguage('es');
    expect(i18n.language).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  });

  test('unknown keys yield undefined', () => {
    expect(translateKey('nope.missing', {})).toBeUndefined();
  });
});
