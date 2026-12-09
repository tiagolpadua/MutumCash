import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const root = resolve(__dirname, '../..');

function filesUnder(dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|mts|js)$/.test(name)) out.push(full);
    }
  };
  for (const d of dirs) walk(join(root, d));
  return out;
}

// Qualquer forma de importar um módulo: from 'x', import 'x', import('x'), require('x').
function importsOf(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const re = /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
  return [...src.matchAll(re)].flatMap((m) => m[1] ?? []);
}

test('núcleo e shared não importam electron', () => {
  const offenders = filesUnder(['src/core', 'src/shared']).filter((f) =>
    importsOf(f).some((m) => m === 'electron' || m.startsWith('electron/')),
  );
  expect(offenders).toEqual([]);
});

test('shared não importa builtins do Node', () => {
  const builtin = /^(node:)?(fs|path|os|child_process)(\/.*)?$/;
  const offenders = filesUnder(['src/shared']).filter((f) =>
    importsOf(f).some((m) => builtin.test(m)),
  );
  expect(offenders).toEqual([]);
});
