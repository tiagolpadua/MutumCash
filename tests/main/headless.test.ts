import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { liveAgentLocks } from '@core/agent-lock';
import { BEFORE_RESTORE_SUFFIX } from '@core/folder/constants';
import { handlerContextFromConfig } from '../../src/main/backup';
import {
  redirectConsoleToStderr,
  RESTORE_IN_PROGRESS_MESSAGE,
  runHeadless,
} from '../../src/main/headless';

const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix = 'mutum-headless-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('runHeadless', () => {
  test('cli mode executes operation, holds agent lock during execution, and releases after', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'test.db');
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderrLines: string[] = [];
    let locksDuringWrite: number[] = [];
    let output = '';

    stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      locksDuringWrite = liveAgentLocks(dbPath);
    });

    const code = await runHeadless(
      {
        kind: 'cli',
        args: [
          'accounts.create',
          JSON.stringify({
            name: 'Checking',
            type: 'checking',
            initialBalanceMinor: 0,
          }),
        ],
      },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin,
        stdout,
        stderr: (msg) => stderrLines.push(msg),
      },
    );

    expect(code).toBe(0);
    expect(stderrLines).toEqual([]);
    expect(JSON.parse(output.trim())).toMatchObject({
      ok: true,
      data: { name: 'Checking', type: 'checking' },
    });
    expect(locksDuringWrite).toContain(process.pid);
    expect(liveAgentLocks(dbPath)).toEqual([]);
  });

  test('cli mode awaits backpressured stdout flush before resolving', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'backpressure.db');
    const stdin = new PassThrough();
    const stderrLines: string[] = [];
    const chunks: string[] = [];
    let writeCompleted = false;

    const stdout = new Writable({
      highWaterMark: 16,
      write(chunk: Buffer | string, _encoding, callback) {
        setTimeout(() => {
          chunks.push(
            typeof chunk === 'string' ? chunk : chunk.toString('utf8'),
          );
          writeCompleted = true;
          callback();
        }, 25);
      },
    });

    const code = await runHeadless(
      { kind: 'cli', args: ['--list'] },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin,
        stdout,
        stderr: (msg) => stderrLines.push(msg),
      },
    );

    expect(code).toBe(0);
    expect(stderrLines).toEqual([]);
    expect(writeCompleted).toBe(true);
    const parsed = JSON.parse(chunks.join('').trim()) as Array<{
      name: string;
    }>;
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.some((op) => op.name === 'accounts.list')).toBe(true);
    expect(liveAgentLocks(dbPath)).toEqual([]);
  });

  test('refuses to start while a restore is pending, without creating db or lock', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'work.db');
    writeFileSync(`${dbPath}${BEFORE_RESTORE_SUFFIX}`, '', 'utf8');

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderrLines: string[] = [];

    const code = await runHeadless(
      { kind: 'cli', args: ['--list'] },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin,
        stdout,
        stderr: (msg) => stderrLines.push(msg),
      },
    );

    expect(code).toBe(1);
    expect(stderrLines).toEqual([RESTORE_IN_PROGRESS_MESSAGE]);
    expect(existsSync(dbPath)).toBe(false);
    expect(existsSync(`${dbPath}.agents`)).toBe(false);
  });

  test('holds the agent lock before opening the database', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'order.db');
    let locksAtOpen: number[] | null = null;
    const original = Database.prototype.pragma;
    vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (
      this: Database.Database,
      ...args: Parameters<Database.Database['pragma']>
    ) {
      locksAtOpen ??= liveAgentLocks(dbPath);
      return original.apply(this, args);
    });

    const code = await runHeadless(
      { kind: 'cli', args: ['--list'] },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: () => {},
      },
    );

    expect(code).toBe(0);
    expect(locksAtOpen).toContain(process.pid);
    expect(liveAgentLocks(dbPath)).toEqual([]);
  });

  test('releases the agent lock when the database cannot be opened', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'broken.db');
    writeFileSync(dbPath, 'this is not a sqlite database at all', 'utf8');
    const stderrLines: string[] = [];

    const code = await runHeadless(
      { kind: 'cli', args: ['--list'] },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: (msg) => stderrLines.push(msg),
      },
    );

    expect(code).toBe(1);
    expect(stderrLines.length).toBeGreaterThan(0);
    expect(liveAgentLocks(dbPath)).toEqual([]);
  });

  test('returns 1 and writes error to stderr when dbPath directory does not exist', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'nonexistent-subdir', 'test.db');
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderrLines: string[] = [];

    const code = await runHeadless(
      { kind: 'cli', args: ['--list'] },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin,
        stdout,
        stderr: (msg) => stderrLines.push(msg),
      },
    );

    expect(code).toBe(1);
    expect(stderrLines.length).toBeGreaterThan(0);
    expect(stderrLines[0]!.length).toBeGreaterThan(0);
    expect(existsSync(join(dir, 'nonexistent-subdir'))).toBe(false);
  });

  test('mcp mode serves initialize and tools/list over stdio and cleans up on stdin end', async () => {
    const dir = await makeTempDir();
    const dbPath = join(dir, 'mcp.db');
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderrLines: string[] = [];
    const closeSpy = vi.spyOn(Database.prototype, 'close');

    const messages: Record<string, unknown>[] = [];
    let buffer = '';
    let notifyMessage: (() => void) | null = null;

    stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.length > 0) {
          messages.push(JSON.parse(line) as Record<string, unknown>);
          notifyMessage?.();
        }
        nl = buffer.indexOf('\n');
      }
    });

    const waitForMessages = (count: number): Promise<void> =>
      new Promise((resolve) => {
        if (messages.length >= count) {
          resolve();
          return;
        }
        notifyMessage = () => {
          if (messages.length >= count) {
            notifyMessage = null;
            resolve();
          }
        };
      });

    const runPromise = runHeadless(
      { kind: 'mcp' },
      {
        dbPath,
        migrationsPath: 'drizzle',
        stdin,
        stdout,
        stderr: (msg) => stderrLines.push(msg),
      },
    );

    const initReq = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0.0' },
      },
    };
    stdin.write(`${JSON.stringify(initReq)}\n`);
    await waitForMessages(1);

    expect(liveAgentLocks(dbPath)).toContain(process.pid);

    const listReq = {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    };
    stdin.write(`${JSON.stringify(listReq)}\n`);
    await waitForMessages(2);

    const listResp = messages.find((m) => m['id'] === 2) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(listResp?.result?.tools?.length).toBeGreaterThan(0);
    expect(
      listResp?.result?.tools?.some((t) => t.name === 'accounts_list'),
    ).toBe(true);

    expect(closeSpy).not.toHaveBeenCalled();

    stdin.end();
    const code = await runPromise;

    expect(code).toBe(0);
    expect(stderrLines).toEqual([]);
    expect(liveAgentLocks(dbPath)).toEqual([]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});

describe('redirectConsoleToStderr', () => {
  test('routes log, info and debug to console.error', () => {
    const error = vi.fn<(...args: unknown[]) => void>();
    const target = {
      log: vi.fn<(...args: unknown[]) => void>(),
      info: vi.fn<(...args: unknown[]) => void>(),
      debug: vi.fn<(...args: unknown[]) => void>(),
      error,
    } as unknown as Console;

    redirectConsoleToStderr(target);
    target.log('a');
    target.info('b');
    target.debug('c');

    expect(error.mock.calls).toEqual([['a'], ['b'], ['c']]);
  });
});

const fixedNow = (): Date => new Date('2026-12-10T00:00:00.000Z');

describe('handlerContextFromConfig', () => {
  test('uses defaultBackupDir and creates it when config file is absent', async () => {
    const dir = await makeTempDir();
    const configFile = join(dir, 'backup-config.json');
    const defaultBackupDir = join(dir, 'backups');

    const ctx = handlerContextFromConfig({
      configFile,
      defaultBackupDir,
      folder: { id: 'f1', name: 'Main' },
      appVersion: '1.0.0',
      now: fixedNow,
    });

    expect(ctx).toEqual({
      backupDir: defaultBackupDir,
      isDefaultBackupDir: true,
      folder: { id: 'f1', name: 'Main' },
      appVersion: '1.0.0',
      now: fixedNow,
    });
    expect(existsSync(defaultBackupDir)).toBe(true);
  });

  test('uses configured custom backupDir when set in config file', async () => {
    const dir = await makeTempDir();
    const configFile = join(dir, 'backup-config.json');
    const customDir = join(dir, 'custom-backups');
    mkdirSync(customDir, { recursive: true });
    writeFileSync(
      configFile,
      JSON.stringify({ backupDir: customDir, autoBackup: true }),
      'utf8',
    );

    const ctx = handlerContextFromConfig({
      configFile,
      defaultBackupDir: join(dir, 'default-backups'),
      folder: { id: 'f2', name: 'Personal' },
      appVersion: '1.0.0',
    });

    expect(ctx.backupDir).toBe(customDir);
    expect(ctx.isDefaultBackupDir).toBe(false);
    expect(ctx.folder).toEqual({ id: 'f2', name: 'Personal' });
    expect(ctx.now()).toBeInstanceOf(Date);
  });
});
