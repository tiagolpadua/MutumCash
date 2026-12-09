import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createI18n } from '@shared/i18n';

const en = createI18n('en');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function matches(dir: string, re: RegExp): string[] {
  return files(dir).flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(re)].map((m) => m[1]!),
  );
}

test('toda chave usada em AppError do core existe em en.json', () => {
  const keys = matches('src/core', /new AppError\(\s*[^,]+,\s*'([^']+)'/gu);
  expect(keys.length).toBeGreaterThan(5);
  expect(keys.filter((k) => !en.exists(k))).toEqual([]);
});

test('toda chave validation.* dos schemas existe em en.json', () => {
  const keys = matches('src/shared/schemas', /'(validation\.\w+)'/gu);
  expect(keys.length).toBeGreaterThan(5);
  expect(keys.filter((k) => !en.exists(k))).toEqual([]);
});
