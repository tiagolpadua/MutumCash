import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { HandlerContext } from '@core/context';
import { createFolder } from '@core/folder/create';
import { FolderSession } from '@core/folder/session';
import type { FolderDeps } from '@core/folder/types';
import { api } from '@shared/api';
import { registerIpc } from '../../src/main/ipc';

const tempDirs: string[] = [];
const sessions: FolderSession[] = [];

afterEach(async () => {
  await Promise.all(
    sessions.splice(0).map((s) => s.close({ timeoutMs: 1000 })),
  );
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function makeSession(): Promise<FolderSession> {
  const root = await mkdtemp(join(tmpdir(), 'mutum-ipc-'));
  tempDirs.push(root);
  const userData = join(root, 'userData');
  const folderDir = join(root, 'folder');
  const deps: FolderDeps = {
    userData,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '11111111-1111-4111-8111-111111111111',
      machineName: 'TestMac',
    },
    appVersion: '1.0.0',
    now: () => new Date('2026-12-09T12:00:00.000Z'),
  };
  await Promise.all([
    mkdir(userData, { recursive: true }),
    mkdir(folderDir, { recursive: true }),
  ]);
  const res = await createFolder(folderDir, deps);
  if (res.kind !== 'ok') {
    throw new Error(`createFolder failed: ${res.kind}`);
  }
  const session = new FolderSession(res.folder, deps);
  sessions.push(session);
  return session;
}

function setupHandlers(
  getSession: () => FolderSession | null,
  getContext?: (session: FolderSession) => HandlerContext,
) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  registerIpc(
    { handle: (ch, fn) => void handlers.set(ch, fn as never) },
    getSession,
    getContext,
  );
  return handlers;
}

describe('registerIpc', () => {
  test('registers one handler per operation and delegates to invoke', async () => {
    const session = await makeSession();
    const handlers = setupHandlers(() => session);

    expect([...handlers.keys()].toSorted()).toEqual(
      Object.keys(api)
        .map((k) => `api:${k}`)
        .toSorted(),
    );
    expect(await handlers.get('api:categories.list')!({}, {})).toMatchObject({
      ok: true,
    });
  });

  test('api returns NO_FOLDER without a session', async () => {
    const handlers = setupHandlers(() => null);

    expect(await handlers.get('api:categories.list')!({}, {})).toEqual({
      ok: false,
      error: {
        code: 'NO_FOLDER',
        key: 'errors.noFolder',
        params: {},
        message: 'No data folder is open',
      },
    });
  });

  test('successful op marks the session changed', async () => {
    const session = await makeSession();
    const markSpy = vi.spyOn(session, 'markChanged');
    const handlers = setupHandlers(() => session);

    const res = await handlers.get('api:accounts.create')!(
      {},
      { name: 'Checking', type: 'checking', initialBalanceMinor: 0 },
    );

    expect(res).toMatchObject({ ok: true });
    expect(markSpy).toHaveBeenCalledTimes(1);
  });

  test('failed op does not mark the session changed', async () => {
    const session = await makeSession();
    const markSpy = vi.spyOn(session, 'markChanged');
    const handlers = setupHandlers(() => session);

    const res = await handlers.get('api:accounts.create')!({}, {});

    expect(res).toMatchObject({ ok: false });
    expect(markSpy).not.toHaveBeenCalled();
  });

  test('calls getContext per request with the active session and skips it when no session is open', async () => {
    const session = await makeSession();
    const backupDir = await mkdtemp(join(tmpdir(), 'mutum-ipc-backup-'));
    tempDirs.push(backupDir);

    const getContext = vi.fn<(active: FolderSession) => HandlerContext>(
      (active) => ({
        backupDir,
        isDefaultBackupDir: true,
        folder: { id: active.folder.folderId, name: active.folder.name },
        appVersion: '1.0.0',
        now: () => new Date(2026, 11, 9, 15, 0, 0),
      }),
    );

    let current: FolderSession | null = null;
    const handlers = setupHandlers(() => current, getContext);

    expect(await handlers.get('api:backup.list')!({}, {})).toMatchObject({
      ok: false,
      error: { code: 'NO_FOLDER' },
    });
    expect(getContext).not.toHaveBeenCalled();

    current = session;
    expect(await handlers.get('api:backup.create')!({}, {})).toMatchObject({
      ok: true,
    });
    expect(await handlers.get('api:backup.list')!({}, {})).toMatchObject({
      ok: true,
      data: {
        backups: [expect.objectContaining({ kind: 'manual' })],
      },
    });
    expect(getContext).toHaveBeenCalledTimes(2);
    expect(getContext).toHaveBeenNthCalledWith(1, session);
    expect(getContext).toHaveBeenNthCalledWith(2, session);
  });
});
