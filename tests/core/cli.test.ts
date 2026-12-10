import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { runCli } from '@core/cli';
import type { HandlerContext } from '@core/context';
import { api, type OpName } from '@shared/api';
import { createTestDb } from '../helpers/db';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function captureCli(
  args: string[],
  ctx?: HandlerContext,
  db = createTestDb(),
): { code: number; lines: string[]; parsed: unknown } {
  const lines: string[] = [];
  const code = runCli(db, args, (line) => lines.push(line), ctx);
  expect(lines).toHaveLength(1);
  return { code, lines, parsed: JSON.parse(lines[0]!) };
}

describe('CLI', () => {
  test('--list outputs all contract operations with metadata and exits 0', () => {
    const { code, parsed } = captureCli(['--list']);
    expect(code).toBe(0);

    const list = parsed as Array<{
      name: string;
      description: string;
      destructive: boolean;
      readOnly: boolean;
    }>;
    const opNames = Object.keys(api) as OpName[];
    expect(list).toHaveLength(opNames.length);

    const createMany = list.find((op) => op.name === 'transactions.createMany');
    expect(createMany).toEqual({
      name: 'transactions.createMany',
      description: api['transactions.createMany'].description,
      destructive: false,
      readOnly: false,
    });

    const settingsUpdate = list.find((op) => op.name === 'settings.update');
    expect(settingsUpdate).toEqual({
      name: 'settings.update',
      description: api['settings.update'].description,
      destructive: true,
      readOnly: false,
    });
  });

  test('executes valid accounts.create and exits 0 with ok: true', () => {
    const db = createTestDb();
    const { code, parsed } = captureCli(
      [
        'accounts.create',
        JSON.stringify({
          name: 'Nubank',
          type: 'checking',
          initialBalanceMinor: 1500,
        }),
      ],
      undefined,
      db,
    );

    expect(code).toBe(0);
    expect(parsed).toMatchObject({
      ok: true,
      data: {
        name: 'Nubank',
        type: 'checking',
        initialBalanceMinor: 1500,
      },
    });
  });

  test('defaults input to empty object when json arg is omitted', () => {
    const { code, parsed } = captureCli(['accounts.list']);
    expect(code).toBe(0);
    expect(parsed).toEqual({ ok: true, data: [] });
  });

  test('returns exit code 1 and NOT_FOUND for accounts.delete with nonexistent id', () => {
    const { code, parsed } = captureCli([
      'accounts.delete',
      JSON.stringify({ id: 99999 }),
    ]);

    expect(code).toBe(1);
    expect(parsed).toMatchObject({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        key: 'errors.accountNotFound',
      },
    });
  });

  test('returns exit code 1 and validation.invalidInput for invalid JSON', () => {
    const { code, parsed } = captureCli(['accounts.create', '{nope']);

    expect(code).toBe(1);
    expect(parsed).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'validation.invalidInput',
        params: {},
        message: 'Invalid input',
      },
    });
  });

  test('returns exit code 1 and validation.invalidInput for empty args', () => {
    const { code, parsed } = captureCli([]);

    expect(code).toBe(1);
    expect(parsed).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'validation.invalidInput',
        params: {},
        message: 'Invalid input',
      },
    });
  });

  test('returns exit code 1 and validation.invalidInput for extra arguments', () => {
    const { code, parsed } = captureCli(['accounts.list', '{}', 'extra']);

    expect(code).toBe(1);
    expect(parsed).toEqual({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'validation.invalidInput',
        params: {},
        message: 'Invalid input',
      },
    });
  });

  test('forwards HandlerContext to operations like backup.list', () => {
    const backupDir = mkdtempSync(join(tmpdir(), 'mutum-cli-backup-'));
    cleanups.push(() => rmSync(backupDir, { recursive: true, force: true }));

    const ctx: HandlerContext = {
      backupDir,
      isDefaultBackupDir: true,
      folder: { id: 'folder-cli', name: 'Personal' },
      appVersion: '1.0.0',
      now: () => new Date(2026, 11, 9, 12, 0, 0),
    };

    const { code, parsed } = captureCli(['backup.list'], ctx);
    expect(code).toBe(0);
    expect(parsed).toEqual({
      ok: true,
      data: {
        dir: join(backupDir, 'folder-cli'),
        isDefaultDir: true,
        backups: [],
      },
    });
  });
});
