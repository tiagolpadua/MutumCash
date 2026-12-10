import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  acquireAgentLock,
  agentLockDir,
  liveAgentLocks,
  pidIsAlive,
} from '@core/agent-lock';

const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function makeTempDbPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mutum-agent-lock-'));
  tempDirs.push(dir);
  return join(dir, 'mutumcash.db');
}

describe('agent-lock', () => {
  test('agentLockDir appends .agents to dbPath', () => {
    expect(agentLockDir('/tmp/data/mutumcash.db')).toBe(
      '/tmp/data/mutumcash.db.agents',
    );
  });

  test('liveAgentLocks returns empty array when lock directory does not exist', async () => {
    const db = await makeTempDbPath();
    expect(liveAgentLocks(db, () => true)).toEqual([]);
  });

  test('acquireAgentLock creates a lock file and release is idempotent', async () => {
    const db = await makeTempDbPath();
    const release = acquireAgentLock(db, 111);

    const lockFile = join(agentLockDir(db), '111.lock');
    expect(existsSync(lockFile)).toBe(true);
    const payload = JSON.parse(readFileSync(lockFile, 'utf8')) as {
      pid: number;
      startedAt: string;
    };
    expect(payload.pid).toBe(111);
    expect(Number.isNaN(Date.parse(payload.startedAt))).toBe(false);

    expect(liveAgentLocks(db, () => true)).toEqual([111]);

    expect(() => release()).not.toThrow();
    expect(() => release()).not.toThrow();
    expect(existsSync(lockFile)).toBe(false);
    expect(liveAgentLocks(db, () => true)).toEqual([]);
  });

  test('liveAgentLocks removes stale lock files for dead PIDs', async () => {
    const db = await makeTempDbPath();
    acquireAgentLock(db, 222);

    const lockFile = join(agentLockDir(db), '222.lock');
    expect(existsSync(lockFile)).toBe(true);

    expect(liveAgentLocks(db, (p) => p !== 222)).toEqual([]);
    expect(existsSync(lockFile)).toBe(false);
  });

  test('liveAgentLocks keeps live locks, prunes dead ones, and ignores unrelated files', async () => {
    const db = await makeTempDbPath();
    acquireAgentLock(db, 101);
    acquireAgentLock(db, 202);
    writeFileSync(join(agentLockDir(db), 'notes.txt'), 'ignore me', 'utf8');

    expect(liveAgentLocks(db, (p) => p === 101)).toEqual([101]);
    expect(existsSync(join(agentLockDir(db), '101.lock'))).toBe(true);
    expect(existsSync(join(agentLockDir(db), '202.lock'))).toBe(false);
    expect(existsSync(join(agentLockDir(db), 'notes.txt'))).toBe(true);
  });

  test('pidIsAlive returns true for the current process', () => {
    expect(pidIsAlive(process.pid)).toBe(true);
  });

  test('pidIsAlive handles ESRCH as false, EPERM as true, and non-positive PIDs as false', () => {
    expect(pidIsAlive(0)).toBe(false);
    expect(pidIsAlive(-1)).toBe(false);

    const killSpy = vi.spyOn(process, 'kill');

    killSpy.mockImplementationOnce(() => {
      const err = new Error('ESRCH') as NodeJS.ErrnoException;
      err.code = 'ESRCH';
      throw err;
    });
    expect(pidIsAlive(999999)).toBe(false);

    killSpy.mockImplementationOnce(() => {
      const err = new Error('EPERM') as NodeJS.ErrnoException;
      err.code = 'EPERM';
      throw err;
    });
    expect(pidIsAlive(1)).toBe(true);
  });
});
