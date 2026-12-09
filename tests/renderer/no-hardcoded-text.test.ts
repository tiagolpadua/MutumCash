import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Every renderer .tsx except the generated shadcn primitives.
const sources = import.meta.glob(
  [
    '../../src/renderer/src/**/*.tsx',
    '!../../src/renderer/src/components/ui/**',
  ],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

const ALLOWED = new Set(['MutumCash']);
const ATTRIBUTES = new Set(['aria-label', 'placeholder', 'title']);
const TOASTS = new Set(['success', 'error', 'info']);
const HAS_LETTER = /\p{L}/u;

function offenders(source: string): string[] {
  const file = ts.createSourceFile(
    'x.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: string[] = [];
  const check = (kind: string, text: string): void => {
    const value = text.trim();
    if (HAS_LETTER.test(value) && !ALLOWED.has(value)) {
      found.push(`${kind}: ${value}`);
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) check('text', node.text);
    if (
      ts.isJsxAttribute(node) &&
      ATTRIBUTES.has(node.name.getText(file)) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer)
    ) {
      check(node.name.getText(file), node.initializer.text);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(file) === 'toast' &&
      TOASTS.has(node.expression.name.text)
    ) {
      const [first] = node.arguments;
      if (
        first &&
        (ts.isStringLiteral(first) ||
          ts.isNoSubstitutionTemplateLiteral(first) ||
          ts.isTemplateExpression(first))
      ) {
        check('toast', first.getText(file));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('no hard-coded user-visible text', () => {
  it('flags literals (self-check)', () => {
    expect(offenders('const a = <p>Olá</p>;')).toHaveLength(1);
    expect(offenders('const a = <input placeholder="Buscar" />;')).toHaveLength(
      1,
    );
    expect(
      offenders('const a = <b aria-label="Ok" title="x" />;'),
    ).toHaveLength(2);
    expect(offenders("toast.success('Salvo');")).toHaveLength(1);
    expect(offenders('toast.error(`Falhou ${x}`);')).toHaveLength(1);
    expect(
      offenders(
        'const a = <p title={t("a")}>{t("a")} · <b>MutumCash</b> {x > 1 ? 1 : 2}</p>;',
      ),
    ).toHaveLength(0);
  });

  it('renderer sources contain none', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    const report = Object.entries(sources).flatMap(([file, source]) =>
      offenders(source).map((o) => `${file} -> ${o}`),
    );
    expect(report).toEqual([]);
  });
});
