import { describe, expect, expectTypeOf, test } from 'vitest';
import { z } from 'zod';
import { api, type OpName, type OpOutput } from '@shared/api';
import { MAX_MINOR } from '@shared/money';

const validTx = {
  kind: 'expense',
  description: 'Mercado',
  amountMinor: 1500,
  date: '2026-12-08',
  paid: true,
  accountId: 1,
};

const parse = (name: string, input: unknown) =>
  api[name as OpName].input.safeParse(input);

describe('contrato de operações', () => {
  test('19 operações, todas com descrição', () => {
    expect(Object.keys(api)).toHaveLength(19);
    for (const op of Object.values(api))
      expect(op.description.trim().length).toBeGreaterThan(20);
  });

  test('descrições e .describe() em inglês (sem acentos do português)', () => {
    const texts: string[] = [];
    for (const op of Object.values(api)) {
      texts.push(op.description);
      const json = JSON.stringify(z.toJSONSchema(op.input));
      for (const m of json.matchAll(/"description":"((?:[^"\\]|\\.)*)"/gu))
        texts.push(m[1]!);
    }
    expect(texts.length).toBeGreaterThan(12);
    for (const t of texts) expect(t).not.toMatch(/[áéíóúãõçâêô]/iu);
  });

  test('toda entrada converte para JSON Schema', () => {
    for (const op of Object.values(api))
      expect(() => z.toJSONSchema(op.input)).not.toThrow();
  });

  test('destrutivas', () => {
    expect(api['settings.update'].destructive).toBe(true);
    expect(
      Object.entries(api)
        .filter(([, o]) => o.destructive)
        .map(([k]) => k)
        .toSorted(),
    ).toEqual(['accounts.delete', 'settings.update', 'transactions.delete']);
  });

  test('readOnly', () => {
    const READ_ONLY = new Set([
      'accounts.list',
      'categories.list',
      'transactions.list',
      'transactions.search',
      'summary.month',
      'summary.groupBy',
      'settings.get',
      'backup.list',
    ]);
    for (const [name, op] of Object.entries(api)) {
      expect(op.readOnly).toBe(READ_ONLY.has(name));
      expect(op.readOnly && op.destructive).toBe(false);
    }
  });

  test.each([
    ['transactions.list', { month: '2026-13' }],
    ['transactions.create', { ...validTx, date: '2026-02-30' }],
    ['transactions.create', { ...validTx, description: '   ' }],
    ['transactions.create', { ...validTx, amountMinor: 0 }],
    ['transactions.create', { ...validTx, amountMinor: -5 }],
    ['transactions.create', { ...validTx, amountMinor: 1.5 }],
    ['transactions.create', { ...validTx, amountMinor: MAX_MINOR + 1 }],
    [
      'accounts.create',
      { name: '  ', type: 'checking', initialBalanceMinor: 0 },
    ],
    ['accounts.create', { name: 'A', type: 'x', initialBalanceMinor: 0 }],
    [
      'accounts.create',
      { name: 'A', type: 'checking', initialBalanceMinor: 0, color: 'red' },
    ],
    [
      'accounts.create',
      { name: 'A', type: 'checking', initialBalanceMinor: -MAX_MINOR - 1 },
    ],
    [
      'accounts.create',
      { name: 'A', type: 'checking', initialBalanceMinor: MAX_MINOR + 1 },
    ],
    ['transactions.update', { id: 1, amountMinor: 0 }],
    ['transactions.update', { id: 1, date: '2026-02-30' }],
    ['accounts.delete', { id: 0 }],
    ['summary.month', { month: '26-1' }],
  ])('%s rejeita entrada inválida', (name, input) => {
    expect(parse(name, input).success).toBe(false);
  });

  test('saldo inicial negativo é aceito', () => {
    expect(
      parse('accounts.create', {
        name: 'Conta',
        type: 'checking',
        initialBalanceMinor: -5000,
      }).success,
    ).toBe(true);
  });

  test('transactions.create aceita entrada válida e limpa o texto', () => {
    const r = api['transactions.create'].input.safeParse({
      ...validTx,
      description: '  Mercado  ',
    });
    expect(r.success && r.data.description).toBe('Mercado');
  });

  test('transactions.update aceita null para limpar categoria e notas', () => {
    expect(
      parse('transactions.update', { id: 1, categoryId: null, notes: null })
        .success,
    ).toBe(true);
    expect(parse('transactions.update', { id: 1 }).success).toBe(true);
    expect(parse('transactions.update', { categoryId: 2 }).success).toBe(false);
  });

  test('accounts.update é parcial e exige id', () => {
    expect(parse('accounts.update', { id: 1, name: 'Nova' }).success).toBe(
      true,
    );
    expect(parse('accounts.update', { name: 'Nova' }).success).toBe(false);
  });

  test('opcionais: includeArchived, kind, accountId', () => {
    expect(parse('accounts.list', {}).success).toBe(true);
    expect(parse('categories.list', {}).success).toBe(true);
    expect(parse('summary.month', { month: '2026-12' }).success).toBe(true);
    expect(parse('accounts.archive', { id: 1, archived: true }).success).toBe(
      true,
    );
  });

  test('operações void têm saída null (compile-time)', () => {
    const ok: OpOutput<'accounts.delete'> = null;
    expect(ok).toBeNull();
    expectTypeOf<OpOutput<'accounts.delete'>>().toEqualTypeOf<null>();
    expectTypeOf<OpOutput<'transactions.delete'>>().toEqualTypeOf<null>();
  });

  test('contrato não expõe restore nem backupDir/autoBackup', () => {
    for (const name of Object.keys(api)) {
      expect(name).not.toMatch(/restore/i);
    }
    for (const op of Object.values(api)) {
      const schemaJson = z.toJSONSchema(op.input) as {
        properties?: Record<string, unknown>;
      };
      for (const key of Object.keys(schemaJson.properties ?? {})) {
        expect(key).not.toMatch(/backupDir|autoBackup/);
      }
    }
  });
});
