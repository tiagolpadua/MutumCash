import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDb } from '@core/db/client';
import { accounts } from '@core/db/schema';
import { MANIFEST_FILE } from '@core/folder/constants';
import { createFolder } from '@core/folder/create';
import { legacyDbPath } from '@core/folder/import-legacy';
import { readLock, readManifest, writeManifest } from '@core/folder/manifest';
import * as openModule from '@core/folder/open';
import type { Ask } from '@core/folder/open';
import { touchRecent } from '@core/folder/recent';
import { FolderSession } from '@core/folder/session';
import { initializeSettings } from '@core/services/settings';
import { AppError } from '@shared/errors';
import type { FolderState } from '@shared/folder';
import {
  FolderController,
  registerFolderIpc,
  type ControllerDeps,
} from '../../src/main/folder-controller';

let root: string;
let userData: string;
let currentTime: Date;
const controllers: FolderController[] = [];

function createTestDeps(
  overrides: Partial<ControllerDeps> = {},
): ControllerDeps & {
  states: FolderState[];
  errors: string[];
  dataChangedCount: number;
  revealed: string[];
} {
  const states: FolderState[] = [];
  const errors: string[] = [];
  const revealed: string[] = [];
  const tracker = {
    dataChangedCount: 0,
  };

  const deps: ControllerDeps = {
    userData,
    migrationsFolder: 'drizzle',
    machine: {
      machineId: '11111111-1111-4111-8111-111111111111',
      machineName: 'MacA',
    },
    appVersion: '1.0.0',
    now: () => currentTime,
    ask: (async (q) => {
      throw new Error(`Unexpected ask: ${JSON.stringify(q)}`);
    }) as Ask,
    askCloseUnpublished: async () => 'close',
    pickFolder: async () => null,
    showError: (key) => {
      errors.push(key);
    },
    onState: (s) => {
      states.push(s);
    },
    onDataChanged: () => {
      tracker.dataChangedCount += 1;
    },
    reveal: (p) => {
      revealed.push(p);
    },
    ...overrides,
  };

  return Object.assign(deps, {
    states,
    errors,
    revealed,
    get dataChangedCount() {
      return tracker.dataChangedCount;
    },
  });
}

function trackController(c: FolderController): FolderController {
  controllers.push(c);
  return c;
}

async function seedFolder(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const res = await createFolder(dir, createTestDeps());
  if (res.kind !== 'ok') {
    throw new Error(`seedFolder failed: ${res.kind}`);
  }
  const folderId = res.folder.folderId;
  res.folder.db.$client.close();
  return folderId;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mutum-controller-'));
  userData = join(root, 'userData');
  await mkdir(userData, { recursive: true });
  currentTime = new Date('2026-12-09T12:00:00.000Z');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(controllers.splice(0).map((c) => c.quit()));
  await rm(root, { recursive: true, force: true });
});

describe('FolderController', () => {
  test('startup reopens most recent available folder', async () => {
    const folderA = join(root, 'FolderA');
    const folderId = await seedFolder(folderA);
    await touchRecent(
      userData,
      { path: folderA, name: 'FolderA', folderId },
      currentTime,
    );

    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await controller.startup();

    expect(controller.session).not.toBeNull();
    expect(controller.session?.folder.path).toBe(folderA);
    expect(await controller.state()).toMatchObject({
      kind: 'open',
      name: 'FolderA',
      path: folderA,
      status: { state: 'saved' },
      conflictCopies: [],
    });
    expect(deps.states.at(-1)).toMatchObject({
      kind: 'open',
      path: folderA,
    });
  });

  test('startup stays none when most recent is unavailable', async () => {
    const missingFolder = join(root, 'MissingFolder');
    const availableFolder = join(root, 'FolderB');
    const folderIdB = await seedFolder(availableFolder);
    await touchRecent(
      userData,
      { path: availableFolder, name: 'FolderB', folderId: folderIdB },
      new Date('2026-12-09T11:00:00.000Z'),
    );
    await touchRecent(
      userData,
      {
        path: missingFolder,
        name: 'MissingFolder',
        folderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      },
      new Date('2026-12-09T12:30:00.000Z'),
    );

    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await controller.startup();

    expect(controller.session).toBeNull();
    expect(await controller.state()).toEqual({
      kind: 'none',
      hasLegacy: false,
      recents: [
        expect.objectContaining({
          path: missingFolder,
          available: false,
        }),
        expect.objectContaining({
          path: availableFolder,
          available: true,
        }),
      ],
    });
    expect(deps.errors).toEqual([]);
  });

  test('opening the already-open folder (including via symlink) is a no-op', async () => {
    const folderA = join(root, 'FolderA');
    const folderId = await seedFolder(folderA);
    const folderSymlink = join(root, 'FolderALink');
    await symlink(folderA, folderSymlink);
    await touchRecent(
      userData,
      { path: folderA, name: 'FolderA', folderId },
      currentTime,
    );

    const deps = createTestDeps({
      pickFolder: async () => folderSymlink,
    });
    const controller = trackController(new FolderController(deps));
    await controller.startup();

    const firstSession = controller.session;
    const lockBefore = await readLock(folderA);
    expect(firstSession).not.toBeNull();
    expect(lockBefore).not.toBeNull();

    currentTime = new Date('2026-12-09T12:05:00.000Z');
    const statesBefore = deps.states.length;

    await controller.open();
    await controller.openRecent(folderA);

    expect(controller.session).toBe(firstSession);
    expect(await readLock(folderA)).toEqual(lockBefore);
    expect(deps.states.length).toBe(statesBefore);
  });

  test('open shows error for non-data folder and stays none', async () => {
    const nonData = join(root, 'NotAFolder');
    await mkdir(nonData, { recursive: true });
    await writeFile(join(nonData, 'notes.txt'), 'hello');

    const deps = createTestDeps({
      pickFolder: async () => nonData,
    });
    const controller = trackController(new FolderController(deps));

    await controller.open();

    expect(controller.session).toBeNull();
    expect(deps.errors).toEqual(['folder.errors.notDataFolder']);
    expect(await controller.state()).toMatchObject({ kind: 'none' });
  });

  test('cancelled picker does not close current session', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    let pickResult: string | null = folderA;
    const deps = createTestDeps({
      pickFolder: async () => pickResult,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();
    const session = controller.session;
    expect(session).not.toBeNull();

    pickResult = null;
    await controller.open();
    await controller.create();
    await controller.migrateLegacy();

    expect(controller.session).toBe(session);
  });

  test('switching folders closes the first one and publishes pending changes', async () => {
    const folderA = join(root, 'FolderA');
    const folderB = join(root, 'FolderB');
    await seedFolder(folderA);
    await seedFolder(folderB);

    let picked = folderA;
    const deps = createTestDeps({
      pickFolder: async () => picked,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    const sessionA = controller.session!;
    sessionA.db
      .insert(accounts)
      .values({ name: 'Wallet', type: 'wallet', initialBalanceMinor: 500 })
      .run();
    sessionA.markChanged();

    const manifestBefore = await readManifest(folderA);
    expect(manifestBefore.kind).toBe('ok');
    const revBefore =
      manifestBefore.kind === 'ok' ? manifestBefore.manifest.revision : 0;

    picked = folderB;
    await controller.open();

    expect(controller.session?.folder.path).toBe(folderB);
    expect(await readLock(folderA)).toBeNull();
    expect(await readLock(folderB)).not.toBeNull();

    const manifestAfter = await readManifest(folderA);
    expect(manifestAfter).toMatchObject({
      kind: 'ok',
      manifest: { revision: revBefore + 1 },
    });
  });

  test('close asks when status is error; cancel keeps the session and aborts switching', async () => {
    const folderA = join(root, 'FolderA');
    const folderB = join(root, 'FolderB');
    await seedFolder(folderA);
    await seedFolder(folderB);

    let closeChoice: 'close' | 'cancel' = 'cancel';
    const askClose = vi.fn<() => Promise<'close' | 'cancel'>>(
      async () => closeChoice,
    );
    let nextPick = folderA;
    const deps = createTestDeps({
      pickFolder: async () => nextPick,
      askCloseUnpublished: askClose,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    // Trigger an error status by making the folder directory read-only during publish
    const session = controller.session!;
    session.db
      .insert(accounts)
      .values({ name: 'Cash', type: 'wallet', initialBalanceMinor: 100 })
      .run();
    await chmod(folderA, 0o555);
    try {
      await session.publishNow();
      expect(session.status.state).toBe('error');

      const closed = await controller.close();
      expect(closed).toBe(false);
      expect(askClose).toHaveBeenCalledTimes(1);
      expect(controller.session).toBe(session);

      // Switching folder also aborts when user cancels closing unpublished session
      nextPick = folderB;
      await controller.open();
      expect(controller.session).toBe(session);

      // Confirming close proceeds even though publish returns published: false
      closeChoice = 'close';
      const closedSecond = await controller.close();
      expect(closedSecond).toBe(true);
      expect(controller.session).toBeNull();
    } finally {
      await chmod(folderA, 0o755);
    }
  });

  test('close asks when status is conflict and closes anyway if publish times out', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    const askClose = vi.fn<() => Promise<'close' | 'cancel'>>(
      async () => 'close',
    );
    const deps = createTestDeps({
      pickFolder: async () => folderA,
      askCloseUnpublished: askClose,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    const manifestRes = await readManifest(folderA);
    if (manifestRes.kind !== 'ok') throw new Error('expected ok manifest');
    await writeManifest(folderA, {
      ...manifestRes.manifest,
      revision: manifestRes.manifest.revision + 1,
      publishedBy: { machineId: '2222', machineName: 'MacB' },
    });

    const session = controller.session!;
    session.db
      .insert(accounts)
      .values({ name: 'Local', type: 'wallet', initialBalanceMinor: 1 })
      .run();
    await session.publishNow();
    expect(session.status.state).toBe('conflict');

    const closeSpy = vi
      .spyOn(session, 'close')
      .mockResolvedValue({ published: false });
    const closed = await controller.close();

    expect(askClose).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(closed).toBe(true);
    expect(controller.session).toBeNull();

    // Restore spy and clean up real session lock/db
    closeSpy.mockRestore();
    await session.close({ timeoutMs: 1000 });
  });

  test('state reports hasLegacy when legacy db exists', async () => {
    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    expect(await controller.state()).toEqual({
      kind: 'none',
      recents: [],
      hasLegacy: false,
    });

    const db = openDb(legacyDbPath(userData), 'drizzle');
    initializeSettings(db, {
      language: 'en',
      region: 'US',
      currency: 'USD',
    });
    db.$client.close();

    expect(await controller.state()).toEqual({
      kind: 'none',
      recents: [],
      hasLegacy: true,
    });
  });

  test('create initializes an empty folder and shows error if not empty', async () => {
    const nonEmpty = join(root, 'NonEmpty');
    await mkdir(nonEmpty, { recursive: true });
    await writeFile(join(nonEmpty, 'file.txt'), 'data');

    const emptyDir = join(root, 'BrandNew');
    await mkdir(emptyDir, { recursive: true });

    let nextPick = nonEmpty;
    const deps = createTestDeps({
      pickFolder: async () => nextPick,
    });
    const controller = trackController(new FolderController(deps));

    await controller.create();
    expect(controller.session).toBeNull();
    expect(deps.errors).toEqual(['folder.errors.notEmpty']);

    nextPick = emptyDir;
    await controller.create();
    expect(controller.session?.folder.path).toBe(emptyDir);
    expect(await controller.recents()).toHaveLength(1);
  });

  test('migrateLegacy moves legacy db to picked empty folder', async () => {
    const db = openDb(legacyDbPath(userData), 'drizzle');
    initializeSettings(db, {
      language: 'en',
      region: 'US',
      currency: 'USD',
    });
    db.insert(accounts)
      .values({ name: 'Legacy', type: 'checking', initialBalanceMinor: 4200 })
      .run();
    db.$client.close();

    const target = join(root, 'MigratedFolder');
    await mkdir(target, { recursive: true });

    const deps = createTestDeps({
      pickFolder: async () => target,
    });
    const controller = trackController(new FolderController(deps));

    await controller.migrateLegacy();

    expect(controller.session?.folder.path).toBe(target);
    expect(controller.session?.db.select().from(accounts).all()).toHaveLength(
      1,
    );
    await controller.close();
    expect(await controller.state()).toMatchObject({
      kind: 'none',
      hasLegacy: false,
    });
  });

  test('open triggers publishNow immediately when openFolder returns publishNow: true', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    const deps = createTestDeps({
      pickFolder: async () => folderA,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    // Simulate local change + crash before closing
    const firstSession = controller.session!;
    firstSession.db
      .insert(accounts)
      .values({ name: 'Unsaved', type: 'wallet', initialBalanceMinor: 999 })
      .run();
    const manifestBefore = await readManifest(folderA);
    const revBefore =
      manifestBefore.kind === 'ok' ? manifestBefore.manifest.revision : 0;
    firstSession.db.$client.close();

    const publishSpy = vi.spyOn(FolderSession.prototype, 'publishNow');

    const deps2 = createTestDeps({
      pickFolder: async () => folderA,
      ask: (async (q) => {
        if (q.kind === 'foreignLock') return 'open';
        throw new Error(`Unexpected ask: ${q.kind}`);
      }) as Ask,
    });
    const controller2 = trackController(new FolderController(deps2));
    await controller2.open();

    expect(publishSpy).toHaveBeenCalledTimes(1);
    await vi.waitFor(async () => {
      const m = await readManifest(folderA);
      expect(m).toMatchObject({
        kind: 'ok',
        manifest: { revision: revBefore + 1 },
      });
    });

    await controller.quit();
  });

  test('recents() exposes availability even while a folder is open', async () => {
    const folderA = join(root, 'FolderA');
    const folderB = join(root, 'FolderB');
    await seedFolder(folderA);
    const idB = await seedFolder(folderB);
    await touchRecent(
      userData,
      { path: folderB, name: 'FolderB', folderId: idB },
      new Date('2026-12-09T11:00:00.000Z'),
    );
    await rm(join(folderB, MANIFEST_FILE));

    const deps = createTestDeps({
      pickFolder: async () => folderA,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    expect(controller.session).not.toBeNull();
    expect(await controller.recents()).toEqual([
      expect.objectContaining({ path: folderA, available: true }),
      expect.objectContaining({ path: folderB, available: false }),
    ]);
  });

  test('removeRecent and clearRecents update list and notify onState', async () => {
    const folderA = join(root, 'FolderA');
    const idA = await seedFolder(folderA);
    await touchRecent(
      userData,
      { path: folderA, name: 'FolderA', folderId: idA },
      currentTime,
    );

    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await controller.removeRecent(folderA);
    expect(await controller.recents()).toEqual([]);
    expect(deps.states.at(-1)).toEqual({
      kind: 'none',
      recents: [],
      hasLegacy: false,
    });

    await touchRecent(
      userData,
      { path: folderA, name: 'FolderA', folderId: idA },
      currentTime,
    );
    await controller.clearRecents();
    expect(await controller.recents()).toEqual([]);
  });

  test('quit closes with QUIT_TIMEOUT_MS and never asks even on conflict', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    const askClose = vi.fn<() => Promise<'close' | 'cancel'>>(
      async () => 'cancel',
    );
    const deps = createTestDeps({
      pickFolder: async () => folderA,
      askCloseUnpublished: askClose,
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    const manifestRes = await readManifest(folderA);
    if (manifestRes.kind !== 'ok') throw new Error('expected ok manifest');
    await writeManifest(folderA, {
      ...manifestRes.manifest,
      revision: manifestRes.manifest.revision + 1,
      publishedBy: { machineId: '2222', machineName: 'MacB' },
    });
    const session = controller.session!;
    session.db
      .insert(accounts)
      .values({ name: 'Local', type: 'wallet', initialBalanceMinor: 1 })
      .run();
    await session.publishNow();
    expect(session.status.state).toBe('conflict');

    const closeSpy = vi.spyOn(session, 'close');
    await controller.quit();

    expect(askClose).not.toHaveBeenCalled();
    expect(closeSpy).toHaveBeenCalledWith({ timeoutMs: 10_000 });
    expect(controller.session).toBeNull();
  });

  test('reveal, publishNow, and resolveConflict delegate cleanly', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    const deps = createTestDeps({
      pickFolder: async () => folderA,
    });
    const controller = trackController(new FolderController(deps));

    controller.reveal();
    await controller.publishNow();
    await controller.resolveConflict('useFolder');
    expect(deps.revealed).toEqual([]);

    await controller.open();
    const session = controller.session!;
    const publishSpy = vi.spyOn(session, 'publishNow');
    const resolveSpy = vi.spyOn(session, 'resolveConflict').mockResolvedValue();

    controller.reveal();
    await controller.publishNow();
    await controller.resolveConflict('keepMine');

    expect(deps.revealed).toEqual([folderA]);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(resolveSpy).toHaveBeenCalledWith('keepMine');
  });

  test('concurrent openRecent calls for the same path serialize into a single session without leaking', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    const openSpy = vi.spyOn(openModule, 'openFolder');
    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await Promise.all([
      controller.openRecent(folderA),
      controller.openRecent(folderA),
    ]);

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(controller.session).not.toBeNull();
    expect(controller.session?.folder.path).toBe(folderA);
    expect(controller.session?.db.$client.open).toBe(true);

    const session = controller.session!;
    await controller.close();
    expect(session.db.$client.open).toBe(false);
    expect(await readLock(folderA)).toBeNull();
  });

  test('concurrent openRecent calls for different paths close the first session cleanly', async () => {
    const folderA = join(root, 'FolderA');
    const folderB = join(root, 'FolderB');
    await seedFolder(folderA);
    await seedFolder(folderB);

    const closeSpy = vi.spyOn(FolderSession.prototype, 'close');
    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await Promise.all([
      controller.openRecent(folderA),
      controller.openRecent(folderB),
    ]);

    expect(controller.session?.folder.path).toBe(folderB);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(await readLock(folderA)).toBeNull();
    expect(await readLock(folderB)).not.toBeNull();
  });

  test('quit does not block behind an open folder picker dialog', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);

    let resolvePicker!: (path: string | null) => void;
    let pickCount = 0;
    const deps = createTestDeps({
      pickFolder: () => {
        pickCount += 1;
        if (pickCount === 1) return Promise.resolve(folderA);
        return new Promise<string | null>((resolve) => {
          resolvePicker = resolve;
        });
      },
    });
    const controller = trackController(new FolderController(deps));
    await controller.open();
    const session = controller.session!;
    expect(session.db.$client.open).toBe(true);

    const pendingOpen = controller.open();
    await controller.quit();

    expect(controller.session).toBeNull();
    expect(session.db.$client.open).toBe(false);

    // Resolving the picker after quit must not open a new session
    resolvePicker(folderA);
    await pendingOpen;
    expect(controller.session).toBeNull();
  });

  test('restore throws NO_FOLDER when no session is open', async () => {
    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));
    const beforeSwap = vi.fn<() => void>();

    await expect(
      controller.restore('/tmp/some-backup.db', beforeSwap),
    ).rejects.toMatchObject({
      code: 'NO_FOLDER',
      key: 'errors.noFolder',
    });
    expect(beforeSwap).not.toHaveBeenCalled();
  });

  test('restore does not call session.restore when beforeSwap throws', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);
    const deps = createTestDeps({ pickFolder: async () => folderA });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    const session = controller.session!;
    const restoreSpy = vi.spyOn(session, 'restore').mockResolvedValue();

    await expect(
      controller.restore('/tmp/some-backup.db', () => {
        throw new Error('safety backup failed');
      }),
    ).rejects.toThrow('safety backup failed');

    expect(restoreSpy).not.toHaveBeenCalled();
  });

  test('restore refuses during a conflict before running beforeSwap', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);
    const deps = createTestDeps({ pickFolder: async () => folderA });
    const controller = trackController(new FolderController(deps));
    await controller.open();

    const session = controller.session!;
    vi.spyOn(session, 'status', 'get').mockReturnValue({
      state: 'conflict',
    } as never);
    const restoreSpy = vi.spyOn(session, 'restore').mockResolvedValue();
    const beforeSwap = vi.fn<() => void>();

    await expect(
      controller.restore('/tmp/some-backup.db', beforeSwap),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      key: 'errors.restoreDuringConflict',
    });
    expect(beforeSwap).not.toHaveBeenCalled();
    expect(restoreSpy).not.toHaveBeenCalled();
  });

  test('onSessionChange fires with session on open and null on close/quit', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);
    const seen: Array<FolderSession | null> = [];
    const deps = createTestDeps({
      pickFolder: async () => folderA,
      onSessionChange: (s) => seen.push(s),
    });
    const controller = trackController(new FolderController(deps));

    await controller.open();
    const firstSession = controller.session!;
    expect(seen).toEqual([firstSession]);

    await controller.close();
    expect(seen).toEqual([firstSession, null]);

    await controller.open();
    const secondSession = controller.session!;
    expect(seen).toEqual([firstSession, null, secondSession]);

    await controller.quit();
    expect(seen).toEqual([firstSession, null, secondSession, null]);
  });

  test('startup survives an fs error from openFolder and stays on the start screen', async () => {
    const folderA = join(root, 'FolderA');
    const folderId = await seedFolder(folderA);
    await touchRecent(
      userData,
      { path: folderA, name: 'FolderA', folderId },
      currentTime,
    );
    const eacces = Object.assign(new Error('EACCES: permission denied'), {
      code: 'EACCES',
    });
    vi.spyOn(openModule, 'openFolder').mockRejectedValue(eacces);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await expect(controller.startup()).resolves.toBeUndefined();

    expect(controller.session).toBeNull();
    expect(deps.errors).toEqual(['folder.errors.unavailable']);
    expect(deps.states.at(-1)).toMatchObject({ kind: 'none' });
    expect(consoleSpy).toHaveBeenCalled();
  });

  test('startup with an unreadable folder does not throw', async () => {
    const folderA = join(root, 'FolderA');
    const folderId = await seedFolder(folderA);
    await touchRecent(
      userData,
      { path: folderA, name: 'FolderA', folderId },
      currentTime,
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Manifest readable (so recents marks it available) but mutumcash.db is not.
    await chmod(join(folderA, 'mutumcash.db'), 0o000);
    try {
      const deps = createTestDeps();
      const controller = trackController(new FolderController(deps));
      await expect(controller.startup()).resolves.toBeUndefined();
      expect(controller.session).toBeNull();
      expect(deps.errors).toEqual(['folder.errors.unavailable']);
      expect(deps.states.at(-1)).toMatchObject({ kind: 'none' });
    } finally {
      await chmod(join(folderA, 'mutumcash.db'), 0o644);
    }
  });

  test('openRecent surfaces an AppError from openFolder by its i18n key', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);
    vi.spyOn(openModule, 'openFolder').mockRejectedValue(
      new AppError('CONFLICT', 'errors.workCopyBlockedByAgent'),
    );

    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));

    await expect(controller.openRecent(folderA)).resolves.toBeUndefined();
    expect(controller.session).toBeNull();
    expect(deps.errors).toEqual(['errors.workCopyBlockedByAgent']);
  });

  test('resolveConflict surfaces an AppError from the session by its i18n key', async () => {
    const folderA = join(root, 'FolderA');
    await seedFolder(folderA);
    const deps = createTestDeps({ pickFolder: async () => folderA });
    const controller = trackController(new FolderController(deps));
    await controller.open();
    vi.spyOn(controller.session!, 'resolveConflict').mockRejectedValue(
      new AppError('CONFLICT', 'errors.workCopyBlockedByAgent'),
    );

    await expect(
      controller.resolveConflict('useFolder'),
    ).resolves.toBeUndefined();
    expect(deps.errors).toEqual(['errors.workCopyBlockedByAgent']);
  });
});

describe('registerFolderIpc', () => {
  test('registers all folder channels and validates arguments', async () => {
    const deps = createTestDeps();
    const controller = trackController(new FolderController(deps));
    const handlers = new Map<string, (...args: unknown[]) => unknown>();

    registerFolderIpc(
      { handle: (ch, fn) => void handlers.set(ch, fn as never) },
      controller,
    );

    expect([...handlers.keys()].toSorted()).toEqual([
      'folder:close',
      'folder:create',
      'folder:migrateLegacy',
      'folder:open',
      'folder:openRecent',
      'folder:publishNow',
      'folder:removeRecent',
      'folder:resolveConflict',
      'folder:reveal',
      'folder:state',
    ]);

    expect(await handlers.get('folder:state')!({})).toEqual({
      kind: 'none',
      recents: [],
      hasLegacy: false,
    });

    const openRecentSpy = vi
      .spyOn(controller, 'openRecent')
      .mockResolvedValue();
    await handlers.get('folder:openRecent')!({}, '/some/path');
    expect(openRecentSpy).toHaveBeenCalledWith('/some/path');

    const removeRecentSpy = vi
      .spyOn(controller, 'removeRecent')
      .mockResolvedValue();
    await handlers.get('folder:removeRecent')!({}, '/some/path');
    expect(removeRecentSpy).toHaveBeenCalledWith('/some/path');

    const resolveSpy = vi
      .spyOn(controller, 'resolveConflict')
      .mockResolvedValue();
    await handlers.get('folder:resolveConflict')!({}, 'useFolder');
    expect(resolveSpy).toHaveBeenCalledWith('useFolder');

    expect(() => handlers.get('folder:openRecent')!({}, 123)).toThrow(
      'invalid folder path',
    );
    expect(() => handlers.get('folder:openRecent')!({}, '')).toThrow(
      'invalid folder path',
    );
    expect(() => handlers.get('folder:removeRecent')!({}, null)).toThrow(
      'invalid folder path',
    );
    expect(() =>
      handlers.get('folder:resolveConflict')!({}, 'invalid'),
    ).toThrow('invalid conflict resolution choice');
  });
});
