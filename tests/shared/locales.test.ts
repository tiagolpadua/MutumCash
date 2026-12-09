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

const languages = Object.keys(resources) as (keyof typeof resources)[];
const others = languages.filter((l) => l !== 'en');

describe('locale files', () => {
  test.each(others)('%s has exactly the keys of en', (lng) => {
    expect(Object.keys(load(lng)).toSorted()).toEqual(
      Object.keys(load('en')).toSorted(),
    );
  });
  test.each(languages)('%s has no empty values', (lng) => {
    expect(
      Object.entries(load(lng)).filter(([, v]) => v.trim() === ''),
    ).toEqual([]);
  });
  test.each(others)('%s keeps the same interpolation params as en', (lng) => {
    const en = load('en');
    const other = load(lng);
    for (const k of Object.keys(en)) {
      expect(params(other[k] ?? '')).toEqual(params(en[k] ?? ''));
    }
  });
});
