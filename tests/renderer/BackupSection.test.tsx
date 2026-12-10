import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BackupNotices } from '@renderer/components/BackupNotices';
import { BackupSection } from '@renderer/components/BackupSection';
import { unwrap } from '@renderer/lib/backup';
import { setLanguage } from '@renderer/lib/i18n';
import { AppError, type Result } from '@shared/errors';
import type { FolderState } from '@shared/folder';
import type {
  AutoBackupResult,
  BackupConfig,
  BackupInspectionSummary,
  BackupList,
  BackupResult,
} from '@shared/schemas/backup';
import type { Settings } from '@shared/schemas/settings';
import { withSettings } from './wrap';

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn<(msg: string) => void>(),
    success: vi.fn<(msg: string) => void>(),
    warning: vi.fn<(msg: string) => void>(),
  },
}));

const EN_US: Settings = {
  language: 'en',
  region: 'US',
  currency: 'USD',
  minorDigits: 2,
};

const invokeMock = vi.fn<(name: string, input: unknown) => Promise<unknown>>();
const statusMock =
  vi.fn<() => Promise<Result<{ lastAuto: AutoBackupResult | null }>>>();
const getConfigMock = vi.fn<() => Promise<Result<BackupConfig>>>();
const setConfigMock =
  vi.fn<(cfg: BackupConfig) => Promise<Result<BackupConfig>>>();
const pickFolderMock = vi.fn<() => Promise<Result<BackupConfig | null>>>();
const saveAsMock = vi.fn<() => Promise<Result<BackupResult | null>>>();
const inspectMock =
  vi.fn<
    (
      arg: { path: string } | { pick: true },
    ) => Promise<Result<BackupInspectionSummary | null>>
  >();
const restoreMock =
  vi.fn<(token: string) => Promise<Result<{ createdAt: string }>>>();

let backupListeners: Array<() => void> = [];
let folderListeners: Array<(s: FolderState) => void> = [];
const folderStateMock = vi.fn<() => Promise<FolderState>>();

const SAMPLE_LIST: BackupList = {
  dir: '/Users/tiago/Backups/folder-1',
  isDefaultDir: false,
  backups: [
    {
      fileName: 'mutumcash-auto-2026-12-08-0912.zip',
      path: '/Users/tiago/Backups/folder-1/mutumcash-auto-2026-12-08-0912.zip',
      kind: 'auto',
      createdAt: '2026-12-08T09:12:00.000Z',
      sizeBytes: 1_258_291,
    },
    {
      fileName: 'mutumcash-pre-restore-2026-12-06-2103.zip',
      path: '/Users/tiago/Backups/folder-1/mutumcash-pre-restore-2026-12-06-2103.zip',
      kind: 'pre-restore',
      createdAt: '2026-12-06T21:03:00.000Z',
      sizeBytes: 512_000,
    },
  ],
};

function makeInspection(
  overrides: Partial<BackupInspectionSummary> = {},
): BackupInspectionSummary {
  return {
    token: 'tok-123',
    manifest: {
      format: 'mutumcash-backup',
      formatVersion: 1,
      appVersion: '1.0.0',
      schemaVersion: 1,
      createdAt: '2026-12-08T09:12:00.000Z',
      kind: 'auto',
      folderId: 'folder-1',
      folderName: 'Finances',
    },
    counts: { accounts: 3, transactions: 412 },
    fileName: 'mutumcash-auto-2026-12-08-0912.zip',
    sameFolder: true,
    ...overrides,
  };
}

function fail(
  code: AppError['code'],
  key: string,
  params: Record<string, string | number> = {},
): Result<never> {
  return {
    ok: false,
    error: { code, key, params, message: `fallback:${key}` },
  };
}

function renderWithProviders(ui: React.ReactNode): {
  queryClient: QueryClient;
} {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const Wrapper = withSettings(EN_US);
  render(
    <QueryClientProvider client={queryClient}>
      <Wrapper>{ui}</Wrapper>
    </QueryClientProvider>,
  );
  return { queryClient };
}

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  setLanguage('en');
  backupListeners = [];
  folderListeners = [];

  invokeMock.mockResolvedValue({ ok: true, data: SAMPLE_LIST });
  statusMock.mockResolvedValue({ ok: true, data: { lastAuto: null } });
  getConfigMock.mockResolvedValue({
    ok: true,
    data: { backupDir: '/Users/tiago/Backups', autoBackup: true },
  });
  setConfigMock.mockImplementation((cfg) =>
    Promise.resolve({ ok: true, data: cfg }),
  );
  pickFolderMock.mockResolvedValue({ ok: true, data: null });
  saveAsMock.mockResolvedValue({ ok: true, data: null });
  inspectMock.mockResolvedValue({ ok: true, data: null });
  restoreMock.mockResolvedValue({
    ok: true,
    data: { createdAt: '2026-12-08T09:12:00.000Z' },
  });
  folderStateMock.mockResolvedValue({
    kind: 'open',
    name: 'Finances',
    path: '/Users/tiago/Finances',
    status: { state: 'saved', at: '2026-12-08T09:12:00.000Z' },
    conflictCopies: [],
  });

  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      invoke: invokeMock,
      onDataChanged: vi.fn<() => () => void>(() => () => {}),
      folder: {
        state: folderStateMock,
        onChanged: vi.fn<(cb: (s: FolderState) => void) => () => void>((cb) => {
          folderListeners.push(cb);
          return () => {
            folderListeners = folderListeners.filter((l) => l !== cb);
          };
        }),
      },
      backup: {
        status: statusMock,
        getConfig: getConfigMock,
        setConfig: setConfigMock,
        pickFolder: pickFolderMock,
        saveAs: saveAsMock,
        inspect: inspectMock,
        restore: restoreMock,
        onChanged: vi.fn<(cb: () => void) => () => void>((cb) => {
          backupListeners.push(cb);
          return () => {
            backupListeners = backupListeners.filter((l) => l !== cb);
          };
        }),
      },
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  setLanguage('en');
});

test('unwrap returns data on ok and throws translated AppError on error', () => {
  expect(unwrap({ ok: true, data: 42 })).toBe(42);
  expect(() =>
    unwrap(fail('CONFLICT', 'errors.restoreDuringConflict')),
  ).toThrowError(AppError);
  expect(() =>
    unwrap(fail('CONFLICT', 'errors.restoreDuringConflict')),
  ).toThrowError('Resolve the sync conflict before restoring a backup');
});

test('renders the backup folder path and two list rows from backup.list', async () => {
  renderWithProviders(<BackupSection />);

  expect(
    await screen.findByText('/Users/tiago/Backups/folder-1'),
  ).toBeInTheDocument();
  expect(
    await screen.findByText('Recent backups of "Finances"'),
  ).toBeInTheDocument();
  expect(screen.getByText('Automatic')).toBeInTheDocument();
  expect(screen.getByText('Before restore')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Restore' })).toHaveLength(2);
});

test('shows warning when backup.list fails with errors.backupDirMissing', async () => {
  invokeMock.mockResolvedValueOnce(
    fail('NOT_FOUND', 'errors.backupDirMissing', { dir: '/Volumes/USB' }),
  );
  renderWithProviders(<BackupSection />);

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(
    'The backup folder /Volumes/USB is not available',
  );
  expect(alert).toHaveTextContent('Automatic backups are not being saved.');
});

test('clicking a row Restore inspects path, confirms without other-folder warning when sameFolder=true, and calls restore', async () => {
  const user = userEvent.setup();
  inspectMock.mockResolvedValueOnce({
    ok: true,
    data: makeInspection({ sameFolder: true }),
  });
  renderWithProviders(<BackupSection />);

  const restoreButtons = await screen.findAllByRole('button', {
    name: 'Restore',
  });
  await user.click(restoreButtons[0]!);

  expect(inspectMock).toHaveBeenCalledWith({
    path: SAMPLE_LIST.backups[0]!.path,
  });

  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent('Finances');
  expect(dialog).toHaveTextContent('3 accounts');
  expect(dialog).toHaveTextContent('412 transactions');
  expect(dialog).not.toHaveTextContent('another data folder');

  await user.click(within(dialog).getByRole('button', { name: 'Restore' }));

  await waitFor(() => expect(restoreMock).toHaveBeenCalledWith('tok-123'));
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/Backup from .+ restored/),
    ),
  );
});

test('clicking Restore shows other-folder warning when sameFolder=false and Cancel never calls restore', async () => {
  const user = userEvent.setup();
  inspectMock.mockResolvedValueOnce({
    ok: true,
    data: makeInspection({
      sameFolder: false,
      manifest: {
        ...makeInspection().manifest,
        folderName: 'Home',
      },
    }),
  });
  renderWithProviders(<BackupSection />);

  const restoreButtons = await screen.findAllByRole('button', {
    name: 'Restore',
  });
  await user.click(restoreButtons[0]!);

  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent(
    'This backup came from another data folder ("Home").',
  );

  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(restoreMock).not.toHaveBeenCalled();
});

test('restore failing with errors.restoreDuringConflict shows translated error toast', async () => {
  const user = userEvent.setup();
  inspectMock.mockResolvedValueOnce({
    ok: true,
    data: makeInspection(),
  });
  restoreMock.mockResolvedValueOnce(
    fail('CONFLICT', 'errors.restoreDuringConflict'),
  );
  renderWithProviders(<BackupSection />);

  const restoreButtons = await screen.findAllByRole('button', {
    name: 'Restore',
  });
  await user.click(restoreButtons[0]!);

  const dialog = await screen.findByRole('alertdialog');
  await user.click(within(dialog).getByRole('button', { name: 'Restore' }));

  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'Resolve the sync conflict before restoring a backup',
    ),
  );
});

test('Back up now calls saveAs; null shows no toast, result shows success toast', async () => {
  const user = userEvent.setup();
  saveAsMock.mockResolvedValueOnce({ ok: true, data: null });
  renderWithProviders(<BackupSection />);

  const btn = await screen.findByRole('button', { name: 'Back up now…' });
  await user.click(btn);
  await waitFor(() => expect(saveAsMock).toHaveBeenCalledTimes(1));
  expect(toast.success).not.toHaveBeenCalled();

  saveAsMock.mockResolvedValueOnce({
    ok: true,
    data: {
      path: '/Users/tiago/Desktop/mutumcash-backup-2026-12-09.zip',
      createdAt: '2026-12-09T10:00:00.000Z',
      sizeBytes: 1024,
    },
  });
  await user.click(btn);
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith(
      'Backup saved to /Users/tiago/Desktop/mutumcash-backup-2026-12-09.zip',
    ),
  );
});

test('Restore… opens picker via inspect({ pick: true }) and handles errors', async () => {
  const user = userEvent.setup();
  inspectMock.mockResolvedValueOnce(fail('VALIDATION', 'errors.backupInvalid'));
  renderWithProviders(<BackupSection />);

  await user.click(await screen.findByRole('button', { name: 'Restore…' }));
  expect(inspectMock).toHaveBeenCalledWith({ pick: true });
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'This file is not a valid MutumCash backup',
    ),
  );
});

test('toggling automatic switch, Change…, and Use default update config', async () => {
  const user = userEvent.setup();
  pickFolderMock.mockResolvedValueOnce({
    ok: true,
    data: { backupDir: '/Volumes/Drive/Backups', autoBackup: true },
  });
  renderWithProviders(<BackupSection />);

  const toggle = await screen.findByRole('switch', {
    name: 'Automatic backups',
  });
  await user.click(toggle);
  await waitFor(() =>
    expect(setConfigMock).toHaveBeenCalledWith({
      backupDir: '/Users/tiago/Backups',
      autoBackup: false,
    }),
  );

  await user.click(screen.getByRole('button', { name: 'Change…' }));
  await waitFor(() => expect(pickFolderMock).toHaveBeenCalledTimes(1));

  await user.click(screen.getByRole('button', { name: 'Use default' }));
  await waitFor(() =>
    expect(setConfigMock).toHaveBeenCalledWith({
      backupDir: null,
      autoBackup: true,
    }),
  );
});

test('renders empty state when there are no backups', async () => {
  invokeMock.mockResolvedValueOnce({
    ok: true,
    data: {
      dir: '/Users/tiago/Library/Application Support/MutumCash/backups/folder-1',
      isDefaultDir: true,
      backups: [],
    },
  });
  getConfigMock.mockResolvedValueOnce({
    ok: true,
    data: { backupDir: null, autoBackup: true },
  });
  renderWithProviders(<BackupSection />);

  expect(await screen.findByText('No backups yet')).toBeInTheDocument();
  expect(screen.getByText('No automatic backups yet')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Use default' })).toBeDisabled();
});

test('BackupNotices shows warning toast at most once per session when lastAuto.ok is false', async () => {
  statusMock.mockResolvedValue({
    ok: true,
    data: {
      lastAuto: {
        ok: false,
        key: 'errors.backupDirMissing',
        params: { dir: '/Volumes/USB' },
        at: '2026-12-09T10:00:00.000Z',
      },
    },
  });

  renderWithProviders(<BackupNotices />);

  await waitFor(() =>
    expect(toast.warning).toHaveBeenCalledWith(
      'The backup folder /Volumes/USB is not available',
    ),
  );
  expect(toast.warning).toHaveBeenCalledTimes(1);

  // Trigger backup:changed event to force refetch — must still only toast once.
  await act(async () => {
    for (const cb of backupListeners) cb();
    await Promise.resolve();
  });
  expect(toast.warning).toHaveBeenCalledTimes(1);
});

test('BackupNotices shows the failure toast again after another folder is opened', async () => {
  statusMock.mockResolvedValue({
    ok: true,
    data: {
      lastAuto: {
        ok: false,
        key: 'errors.backupDirMissing',
        params: { dir: '/Volumes/USB' },
        at: '2026-12-09T10:00:00.000Z',
      },
    },
  });

  renderWithProviders(<BackupNotices />);
  await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));

  await act(async () => {
    for (const cb of folderListeners) {
      cb({
        kind: 'open',
        name: 'Other',
        path: '/Users/tiago/Other',
        status: { state: 'saved', at: '2026-12-09T10:00:00.000Z' },
        conflictCopies: [],
      });
    }
  });
  await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(2));
});

test('backup.onChanged and folder.onChanged invalidate backup queries', async () => {
  const { queryClient } = renderWithProviders(<BackupNotices />);
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

  await act(async () => {
    for (const cb of backupListeners) cb();
  });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['backups'] });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['backupConfig'] });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['backupStatus'] });

  invalidateSpy.mockClear();
  await act(async () => {
    for (const cb of folderListeners) {
      cb({ kind: 'none', recents: [], hasLegacy: false });
    }
  });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['backups'] });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['backupConfig'] });
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['backupStatus'] });
});
