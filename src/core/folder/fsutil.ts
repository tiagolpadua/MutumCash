import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
} from 'node:fs/promises';
import { dirname } from 'node:path';

async function writeAtomicViaTemp(
  target: string,
  populateTmp: (tmp: string) => Promise<void>,
): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  try {
    await populateTmp(tmp);
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** Write `data` to `path + '.tmp'`, fsync, and rename atomically into place. */
export async function writeFileAtomic(
  path: string,
  data: string | Buffer,
): Promise<void> {
  await writeAtomicViaTemp(path, async (tmp) => {
    const fh = await open(tmp, 'w');
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
  });
}

/** Copy `src` to `dest + '.tmp'`, fsync, and rename atomically into place. */
export async function copyFileAtomic(src: string, dest: string): Promise<void> {
  await writeAtomicViaTemp(dest, async (tmp) => {
    await copyFile(src, tmp);
    const fh = await open(tmp, 'r+');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  });
}

/** Compute the lowercase hex SHA-256 digest of a file via streaming read. */
export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

/**
 * Read and parse a JSON file, returning `null` if the file is missing,
 * unreadable, contains invalid JSON, or fails `parse`.
 */
export async function readJson<T>(
  path: string,
  parse: (x: unknown) => T | null,
): Promise<T | null> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return parse(parsed);
}

// Metadata files that file managers drop into any folder they display.
const OS_METADATA_FILES = new Set(['.ds_store', 'desktop.ini', 'thumbs.db']);

/**
 * Return `true` when `path` is an existing directory that is empty, ignoring
 * OS metadata files (`.DS_Store`, `desktop.ini`, `Thumbs.db`).
 */
export async function isEmptyDir(path: string): Promise<boolean> {
  try {
    const entries = await readdir(path);
    return entries.every((name) => OS_METADATA_FILES.has(name.toLowerCase()));
  } catch {
    return false;
  }
}

/** Return `true` if `path` exists and is accessible. */
export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
