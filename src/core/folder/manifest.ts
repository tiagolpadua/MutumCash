import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  LOCK_FILE,
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  STALE_LOCK_MS,
} from './constants';
import { readJson, writeFileAtomic } from './fsutil';
import type { Machine } from './machine';

export type Manifest = {
  format: number;
  folderId: string;
  revision: number;
  schemaVersion: number;
  appVersion: string;
  publishedAt: string;
  publishedBy: Machine;
  sha256: string;
};

export type Lock = {
  machineId: string;
  machineName: string;
  openedAt: string;
  heartbeatAt: string;
};

export type ReadManifestResult =
  | { kind: 'ok'; manifest: Manifest }
  | { kind: 'missing' }
  | { kind: 'invalid' }
  | { kind: 'newerFormat' };

const manifestSchema = z.object({
  format: z.literal(MANIFEST_FORMAT),
  folderId: z.string().min(1),
  revision: z.number().int().nonnegative(),
  schemaVersion: z.number().int().nonnegative(),
  appVersion: z.string().min(1),
  publishedAt: z.string().min(1),
  publishedBy: z.object({
    machineId: z.string().min(1),
    machineName: z.string(),
  }),
  sha256: z.string().min(1),
});

const lockSchema = z.object({
  machineId: z.string().min(1),
  machineName: z.string(),
  openedAt: z.string().min(1),
  heartbeatAt: z.string().min(1),
});

function manifestPath(folder: string): string {
  return join(folder, MANIFEST_FILE);
}

function lockPath(folder: string): string {
  return join(folder, LOCK_FILE);
}

/**
 * Read and validate `mutumcash.json` inside `folder`, distinguishing missing
 * files, corrupt/invalid payloads, and manifests written by a newer format.
 */
export async function readManifest(
  folder: string,
): Promise<ReadManifestResult> {
  let raw: string;
  try {
    raw = await readFile(manifestPath(folder), 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { kind: 'missing' };
    }
    if (code === 'EISDIR') {
      return { kind: 'invalid' };
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'invalid' };
  }

  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'format' in parsed &&
    typeof parsed.format === 'number' &&
    Number.isInteger(parsed.format) &&
    parsed.format > MANIFEST_FORMAT
  ) {
    return { kind: 'newerFormat' };
  }

  const res = manifestSchema.safeParse(parsed);
  if (!res.success) return { kind: 'invalid' };
  return { kind: 'ok', manifest: res.data };
}

/** Atomically write `mutumcash.json` inside `folder`. */
export async function writeManifest(
  folder: string,
  m: Manifest,
): Promise<void> {
  await writeFileAtomic(manifestPath(folder), JSON.stringify(m, null, 2));
}

/** Read and validate `mutumcash.lock.json` inside `folder`, or `null` if missing/corrupt. */
export async function readLock(folder: string): Promise<Lock | null> {
  return readJson(lockPath(folder), (raw) => {
    const res = lockSchema.safeParse(raw);
    return res.success ? res.data : null;
  });
}

/** Atomically write `mutumcash.lock.json` inside `folder`. */
export async function writeLock(folder: string, l: Lock): Promise<void> {
  await writeFileAtomic(lockPath(folder), JSON.stringify(l, null, 2));
}

/** Remove `mutumcash.lock.json` only if it currently belongs to `machineId`. */
export async function removeLock(
  folder: string,
  machineId: string,
): Promise<void> {
  const current = await readLock(folder);
  if (current && current.machineId === machineId) {
    await rm(lockPath(folder), { force: true });
  }
}

/** Return `true` when the lock heartbeat is newer than {@link STALE_LOCK_MS}. */
export function isLockFresh(l: Lock, now: Date): boolean {
  const heartbeatMs = Date.parse(l.heartbeatAt);
  if (Number.isNaN(heartbeatMs)) return false;
  return now.getTime() - heartbeatMs < STALE_LOCK_MS;
}
