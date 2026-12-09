import { describe, expect, test } from 'vitest';
import { resources } from '@shared/i18n';

type Tree = { [k: string]: string | Tree };

function flat(tree: Tree, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).flatMap(([k, v]) =>
      typeof v === 'string'
        ? [[prefix + k, v]]
        : Object.entries(flat(v, `${prefix}${k}.`)),
    ),
  );
}
const load = (lng: keyof typeof resources) =>
  flat(resources[lng].translation as unknown as Tree);
const params = (s: string) => (s.match(/{{\s*\w+\s*}}/g) ?? []).toSorted();

describe('locale files', () => {
  test.each(['pt-BR', 'es'] as const)(
    '%s has exactly the keys of en',
    (lng) => {
      expect(Object.keys(load(lng)).toSorted()).toEqual(
        Object.keys(load('en')).toSorted(),
      );
    },
  );
  test.each(['en', 'pt-BR', 'es'] as const)('%s has no empty values', (lng) => {
    expect(
      Object.entries(load(lng)).filter(([, v]) => v.trim() === ''),
    ).toEqual([]);
  });
  test.each(['pt-BR', 'es'] as const)(
    '%s keeps the same interpolation params as en',
    (lng) => {
      const en = load('en');
      const other = load(lng);
      for (const k of Object.keys(en)) {
        expect(params(other[k] ?? '')).toEqual(params(en[k] ?? ''));
      }
    },
  );
});
