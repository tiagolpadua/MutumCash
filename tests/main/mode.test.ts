import { describe, expect, test } from 'vitest';
import { parseMode } from '../../src/main/mode';

describe('parseMode', () => {
  test('defaults to app mode when no headless flag is present', () => {
    expect(parseMode(['/x/electron', '.'])).toEqual({ kind: 'app' });
  });

  test('parses --mcp without --db', () => {
    expect(parseMode(['/x/MutumCash', '--mcp'])).toEqual({ kind: 'mcp' });
  });

  test('parses --mcp with --db', () => {
    expect(parseMode(['/x/electron', '.', '--mcp', '--db', '/t/a.db'])).toEqual(
      { kind: 'mcp', db: '/t/a.db' },
    );
  });

  test('parses --cli with operation, JSON input, and trailing --db', () => {
    expect(
      parseMode([
        '/x/MutumCash',
        '--cli',
        'accounts.list',
        '{}',
        '--db',
        '/t/a.db',
      ]),
    ).toEqual({
      kind: 'cli',
      db: '/t/a.db',
      args: ['accounts.list', '{}'],
    });
  });

  test('parses --cli with --list', () => {
    expect(parseMode(['/x/MutumCash', '--cli', '--list'])).toEqual({
      kind: 'cli',
      args: ['--list'],
    });
  });

  test('parses --db before --cli without leaking into args', () => {
    expect(
      parseMode([
        '/x/electron',
        '.',
        '--db',
        '/t/a.db',
        '--cli',
        'accounts.list',
      ]),
    ).toEqual({
      kind: 'cli',
      db: '/t/a.db',
      args: ['accounts.list'],
    });
  });
});
