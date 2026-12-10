import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCK_FILE_RE = /^(\d+)\.lock$/;

export function agentLockDir(dbPath: string): string {
  return `${dbPath}.agents`;
}

export function pidIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export function acquireAgentLock(
  dbPath: string,
  pid: number = process.pid,
): () => void {
  const dir = agentLockDir(dbPath);
  mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, `${pid}.lock`);
  const payload = JSON.stringify({
    pid,
    startedAt: new Date().toISOString(),
  });
  writeFileSync(lockPath, payload, 'utf8');

  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      rmSync(lockPath, { force: true });
    } catch {
      // best-effort lock cleanup
    }
  };
}

export function liveAgentLocks(
  dbPath: string,
  isAlive: (pid: number) => boolean = pidIsAlive,
): number[] {
  const dir = agentLockDir(dbPath);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const live: number[] = [];
  for (const name of entries) {
    const match = LOCK_FILE_RE.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (isAlive(pid)) {
      live.push(pid);
    } else {
      try {
        rmSync(join(dir, name), { force: true });
      } catch {
        // best-effort stale lock cleanup
      }
    }
  }
  return live.toSorted((a, b) => a - b);
}
