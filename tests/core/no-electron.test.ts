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
      else if (/\.(ts|tsx)$/.test(name)) out.push(full);
    }
  };
  for (const d of dirs) walk(join(root, d));
  return out;
}

test('núcleo e shared não importam electron', () => {
  const offenders = filesUnder(['src/core', 'src/shared']).filter((f) =>
    /from ['"]electron['"]|require\(['"]electron['"]\)/.test(
      readFileSync(f, 'utf8'),
    ),
  );
  expect(offenders).toEqual([]);
});
