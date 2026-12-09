import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { openDb } from '@core/db/client';
import { categories } from '@core/db/schema';
import { invoke } from '@core/invoke';
import { createAccount } from '@core/services/accounts';
import { listCategories } from '@core/services/categories';
import {
  getSettings,
  initializeSettings,
  updateSettings,
} from '@core/services/settings';
import { listTransactions } from '@core/services/transactions';
import type { AppError } from '@shared/errors';
import en from '@shared/locales/en.json';
import es from '@shared/locales/es.json';
import ptBR from '@shared/locales/pt-BR.json';
import { createEmptyDb, insertTx } from '../helpers/db';

function thrown(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error('did not throw');
}

function withAccount(currency = 'BRL') {
  const db = createEmptyDb();
  initializeSettings(db, { language: 'pt-BR', region: 'BR', currency });
  const acc = createAccount(db, {
    name: 'a',
    type: 'checking',
    initialBalanceMinor: 0,
  });
  return { db, acc };
}

describe('settings', () => {
  test('empty DB: openDb seeds nothing and settings.get is null', () => {
    const db = createEmptyDb();
    expect(getSettings(db)).toBeNull();
    expect(db.select().from(categories).all()).toHaveLength(0);
    expect(invoke(db, 'settings.get', {})).toEqual({ ok: true, data: null });
  });

  test('initialize seeds 12 categories with seed keys in es', () => {
    const db = createEmptyDb();
    const s = initializeSettings(db, {
      language: 'es',
      region: 'MX',
      currency: 'MXN',
    });
    expect(s).toEqual({
      language: 'es',
      region: 'MX',
      currency: 'MXN',
      minorDigits: 2,
    });
    expect(listCategories(db, {})).toHaveLength(12);
    expect(listCategories(db, { kind: 'income' }).map((c) => c.name)).toContain(
      es.categories.salary,
    );
    expect(
      db
        .select()
        .from(categories)
        .all()
        .every((c) => c.seedKey !== null),
    ).toBe(true);
  });

  test('second initialize → CONFLICT settingsAlreadyInitialized', () => {
    const db = createEmptyDb();
    const input = { language: 'en', region: 'US', currency: 'USD' } as const;
    initializeSettings(db, input);
    const err = thrown(() => initializeSettings(db, input));
    expect(err.code).toBe('CONFLICT');
    expect(err.key).toBe('errors.settingsAlreadyInitialized');
    expect(db.select().from(categories).all()).toHaveLength(12);
  });

  test('language change re-translates seeded categories and transaction rows', () => {
    const { db, acc } = withAccount();
    const cat = listCategories(db, { kind: 'expense' }).find(
      (c) => c.name === ptBR.categories.food,
    )!;
    insertTx(db, {
      accountId: acc.id,
      kind: 'expense',
      amountMinor: 100,
      date: '2026-12-01',
      categoryId: cat.id,
    });
    updateSettings(db, { language: 'en' });
    expect(listCategories(db, {}).map((c) => c.name)).toContain(
      en.categories.food,
    );
    expect(listTransactions(db, { month: '2026-12' })[0]?.categoryName).toBe(
      en.categories.food,
    );
  });

  test('category with null seed_key keeps stored name', () => {
    const db = createEmptyDb();
    initializeSettings(db, {
      language: 'pt-BR',
      region: 'BR',
      currency: 'BRL',
    });
    db.insert(categories).values({ name: 'Mercado', kind: 'expense' }).run();
    updateSettings(db, { language: 'en' });
    expect(listCategories(db, {}).map((c) => c.name)).toContain('Mercado');
  });

  test('no accounts: BRL → JPY allowed; minorDigits 0', () => {
    const db = createEmptyDb();
    initializeSettings(db, {
      language: 'pt-BR',
      region: 'BR',
      currency: 'BRL',
    });
    expect(updateSettings(db, { currency: 'JPY' })).toMatchObject({
      currency: 'JPY',
      minorDigits: 0,
    });
  });

  test('accounts + BRL → EUR needs confirm', () => {
    const { db } = withAccount();
    const err = thrown(() => updateSettings(db, { currency: 'EUR' }));
    expect(err.key).toBe('errors.currencyRelabelNeedsConfirmation');
    expect(err.code).toBe('CONFLICT');
    expect(
      updateSettings(db, { currency: 'EUR', confirmRelabel: true }).currency,
    ).toBe('EUR');
  });

  test('accounts + BRL → JPY blocked even with confirm', () => {
    const { db } = withAccount();
    expect(
      thrown(() =>
        updateSettings(db, { currency: 'JPY', confirmRelabel: true }),
      ).key,
    ).toBe('errors.currencyChangeBlocked');
  });

  test('same currency with accounts needs no confirmation; region updates', () => {
    const { db } = withAccount();
    expect(updateSettings(db, { currency: 'BRL', region: 'PT' })).toMatchObject(
      { currency: 'BRL', region: 'PT' },
    );
  });

  test('update before initialize → settingsNotInitialized', () => {
    const db = createEmptyDb();
    expect(thrown(() => updateSettings(db, { language: 'en' })).key).toBe(
      'errors.settingsNotInitialized',
    );
  });

  test('invalid region/currency/language → VALIDATION via invoke', () => {
    const db = createEmptyDb();
    const base = { language: 'en', region: 'US', currency: 'USD' };
    const key = (over: object) => {
      const r = invoke(db, 'settings.initialize', { ...base, ...over });
      return r.ok ? null : r.error.key;
    };
    expect(key({ region: 'ZZ' })).toBe('validation.invalidRegion');
    expect(key({ currency: 'XXX1' })).toBe('validation.invalidCurrency');
    expect(key({ language: 'fr' })).toBe('validation.invalidLanguage');
  });

  test('settings.initialize / update through invoke', () => {
    const db = createEmptyDb();
    expect(
      invoke(db, 'settings.initialize', {
        language: 'en',
        region: 'US',
        currency: 'USD',
      }).ok,
    ).toBe(true);
    expect(invoke(db, 'settings.update', { currency: 'KWD' })).toMatchObject({
      ok: true,
      data: { minorDigits: 3 },
    });
  });
});

describe('settings across connections', () => {
  test('second connection initialize → CONFLICT settingsAlreadyInitialized', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mutum-settings-'));
    const file = join(dir, 'test.db');
    const a = openDb(file, 'drizzle');
    const b = openDb(file, 'drizzle');
    try {
      const input = { language: 'en', region: 'US', currency: 'USD' } as const;
      initializeSettings(a, input);
      const err = thrown(() => initializeSettings(b, input));
      expect(err.code).toBe('CONFLICT');
      expect(err.key).toBe('errors.settingsAlreadyInitialized');
    } finally {
      a.$client.close();
      b.$client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
