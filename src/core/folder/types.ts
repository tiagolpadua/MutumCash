import type { Db } from '../db/client';
import type { Machine } from './machine';
import type { Manifest } from './manifest';

export type FolderDeps = {
  userData: string;
  migrationsFolder: string;
  machine: Machine;
  appVersion: string;
  now: () => Date;
};

export type LocalState = {
  folderPath: string;
  baseRevision: number;
  baseSha256: string;
};

export type OpenFolder = {
  path: string;
  name: string;
  folderId: string;
  cacheDir: string;
  db: Db;
  conflictCopies: string[];
  publishedAt: string;
};

export type PublishResult =
  | { kind: 'unchanged' }
  | { kind: 'published'; revision: number; at: string }
  | { kind: 'conflict'; folderManifest: Manifest | null }
  | { kind: 'error'; error: unknown };
