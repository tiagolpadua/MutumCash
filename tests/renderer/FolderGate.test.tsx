import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FolderGate } from '@renderer/components/FolderGate';
import { setLanguage } from '@renderer/lib/i18n';
import type { FolderState } from '@shared/folder';

vi.mock('sonner', () => ({
  toast: { error: vi.fn<(msg: string) => void>() },
}));

type Listener = (s: FolderState) => void;

let listeners: Listener[] = [];
const stateMock = vi.fn<() => Promise<FolderState>>();
const createMock = vi.fn<() => Promise<void>>();
const openMock = vi.fn<() => Promise<void>>();
const openRecentMock = vi.fn<(path: string) => Promise<void>>();
const removeRecentMock = vi.fn<(path: string) => Promise<void>>();
const migrateLegacyMock = vi.fn<() => Promise<void>>();
const closeMock = vi.fn<() => Promise<boolean>>();
const publishNowMock = vi.fn<() => Promise<void>>();
const resolveConflictMock =
  vi.fn<(choice: 'useFolder' | 'keepMine') => Promise<void>>();
const revealMock = vi.fn<() => Promise<void>>();
const onChangedMock = vi.fn<(cb: Listener) => () => void>((cb) => {
  listeners.push(cb);
  return () => {
    listeners = listeners.filter((item) => item !== cb);
  };
});

function emitFolderChanged(next: FolderState): void {
  act(() => {
    for (const cb of listeners) cb(next);
  });
}

function makeOpen(path: string, name = 'Finances'): FolderState {
  return {
    kind: 'open',
    name,
    path,
    status: { state: 'saved', at: '2026-12-09T12:00:00.000Z' },
    conflictCopies: [],
  };
}

function makeNone(
  overrides: Partial<Extract<FolderState, { kind: 'none' }>> = {},
): FolderState {
  return {
    kind: 'none',
    recents: [],
    hasLegacy: false,
    ...overrides,
  };
}

function renderGate(children: React.ReactNode = <div>app shell</div>): {
  client: QueryClient;
} {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <FolderGate>{children}</FolderGate>
    </QueryClientProvider>,
  );
  return { client };
}

beforeEach(() => {
  listeners = [];
  createMock.mockResolvedValue(undefined);
  openMock.mockResolvedValue(undefined);
  openRecentMock.mockResolvedValue(undefined);
  removeRecentMock.mockResolvedValue(undefined);
  migrateLegacyMock.mockResolvedValue(undefined);
  closeMock.mockResolvedValue(true);
  publishNowMock.mockResolvedValue(undefined);
  resolveConflictMock.mockResolvedValue(undefined);
  revealMock.mockResolvedValue(undefined);

  Object.defineProperty(navigator, 'languages', {
    configurable: true,
    value: ['en-US'],
  });

  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      invoke: vi.fn<() => Promise<unknown>>(),
      onDataChanged: vi.fn<() => () => void>(() => () => undefined),
      theme: {
        get: vi.fn<() => Promise<'system'>>().mockResolvedValue('system'),
        set: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      },
      folder: {
        state: stateMock,
        create: createMock,
        open: openMock,
        openRecent: openRecentMock,
        removeRecent: removeRecentMock,
        migrateLegacy: migrateLegacyMock,
        close: closeMock,
        publishNow: publishNowMock,
        resolveConflict: resolveConflictMock,
        reveal: revealMock,
        onChanged: onChangedMock,
      },
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  setLanguage('en');
});

test('shows splash while folder state is loading', () => {
  stateMock.mockReturnValue(new Promise(() => undefined));
  renderGate();
  expect(screen.getByRole('status')).toBeInTheDocument();
});

test('shows start screen when no folder and calls create/open', async () => {
  const user = userEvent.setup();
  stateMock.mockResolvedValue(makeNone());
  renderGate();

  expect(
    await screen.findByText('Where should your data live?'),
  ).toBeInTheDocument();

  await user.click(
    screen.getByRole('button', { name: 'Create new data folder…' }),
  );
  expect(createMock).toHaveBeenCalledTimes(1);

  await user.click(
    screen.getByRole('button', { name: 'Open existing folder…' }),
  );
  expect(openMock).toHaveBeenCalledTimes(1);
});

test('applies OS language on start screen when no folder is open', async () => {
  Object.defineProperty(navigator, 'languages', {
    configurable: true,
    value: ['pt-BR', 'en'],
  });
  stateMock.mockResolvedValue(makeNone());
  renderGate();

  expect(
    await screen.findByText('Onde seus dados devem ficar?'),
  ).toBeInTheDocument();
  expect(document.documentElement.lang).toBe('pt-BR');
});

test('migrate button only with legacy data', async () => {
  const user = userEvent.setup();
  stateMock.mockResolvedValue(makeNone({ hasLegacy: false }));
  renderGate();

  await screen.findByText('Where should your data live?');
  expect(
    screen.queryByRole('button', {
      name: 'Move my current data to a folder…',
    }),
  ).not.toBeInTheDocument();

  emitFolderChanged(makeNone({ hasLegacy: true }));
  const migrateBtn = await screen.findByRole('button', {
    name: 'Move my current data to a folder…',
  });
  await user.click(migrateBtn);
  expect(migrateLegacyMock).toHaveBeenCalledTimes(1);
});

test('recent entries: available opens, unavailable is disabled, remove calls removeRecent', async () => {
  const user = userEvent.setup();
  const twoDaysAgo = new Date(
    Date.now() - 2 * 24 * 60 * 60 * 1000,
  ).toISOString();
  stateMock.mockResolvedValue(
    makeNone({
      recents: [
        {
          path: '/Users/tiago/OneDrive/Finances',
          name: 'Finances',
          folderId: 'f1',
          lastOpenedAt: twoDaysAgo,
          available: true,
        },
        {
          path: '/Users/tiago/Docs/Mutum',
          name: 'Mutum',
          folderId: 'f2',
          lastOpenedAt: twoDaysAgo,
          available: false,
        },
      ],
    }),
  );
  renderGate();

  const availableBtn = await screen.findByRole('button', {
    name: /Finances/,
  });
  expect(availableBtn).toBeEnabled();
  expect(
    screen.getByText('/Users/tiago/OneDrive/Finances'),
  ).toBeInTheDocument();
  expect(screen.getByText(/2 days ago/)).toBeInTheDocument();

  await user.click(availableBtn);
  expect(openRecentMock).toHaveBeenCalledWith('/Users/tiago/OneDrive/Finances');

  const unavailableBtn = screen.getByRole('button', { name: /Mutum/ });
  expect(unavailableBtn).toBeDisabled();
  expect(screen.getByText('(unavailable)')).toBeInTheDocument();
  await user.click(unavailableBtn);
  expect(openRecentMock).toHaveBeenCalledTimes(1);

  const removeButtons = screen.getAllByRole('button', {
    name: 'Remove from list',
  });
  expect(removeButtons).toHaveLength(2);
  await user.click(removeButtons[1]!);
  expect(removeRecentMock).toHaveBeenCalledWith('/Users/tiago/Docs/Mutum');
});

test('clears query cache when an open folder closes', async () => {
  stateMock.mockResolvedValue(makeOpen('/folders/one', 'One'));
  const { client } = renderGate(<div>open shell</div>);

  expect(await screen.findByText('open shell')).toBeInTheDocument();
  client.setQueryData(['accounts'], [{ id: 1 }]);
  const clearSpy = vi.spyOn(client, 'clear');

  emitFolderChanged(makeNone());
  expect(
    await screen.findByText('Where should your data live?'),
  ).toBeInTheDocument();
  expect(clearSpy).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(['accounts'])).toBeUndefined();
});

test('renders children when a folder is open and remounts + clears query cache on folder change', async () => {
  const mountSpy = vi.fn<() => void>();
  function Child(): React.JSX.Element {
    useEffect(() => {
      mountSpy();
    }, []);
    return <div>child content</div>;
  }

  stateMock.mockResolvedValue(makeOpen('/folders/one', 'One'));
  const { client } = renderGate(<Child />);

  expect(await screen.findByText('child content')).toBeInTheDocument();
  expect(mountSpy).toHaveBeenCalledTimes(1);

  client.setQueryData(['accounts'], [{ id: 1 }]);
  const clearSpy = vi.spyOn(client, 'clear');

  emitFolderChanged(makeOpen('/folders/two', 'Two'));
  expect(await screen.findByText('child content')).toBeInTheDocument();
  expect(mountSpy).toHaveBeenCalledTimes(2);
  expect(clearSpy).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(['accounts'])).toBeUndefined();

  // Status update on the same folder does not remount or clear cache
  emitFolderChanged({
    kind: 'open',
    name: 'Two',
    path: '/folders/two',
    status: { state: 'saving' },
    conflictCopies: [],
  });
  expect(mountSpy).toHaveBeenCalledTimes(2);
  expect(clearSpy).toHaveBeenCalledTimes(1);
});

test('rejected start screen folder actions show error toast', async () => {
  const user = userEvent.setup();
  createMock.mockRejectedValueOnce(new Error('Permission denied'));
  openRecentMock.mockRejectedValueOnce('Disk unmounted');
  stateMock.mockResolvedValue(
    makeNone({
      recents: [
        {
          path: '/Users/tiago/OneDrive/Finances',
          name: 'Finances',
          folderId: 'f1',
          lastOpenedAt: new Date().toISOString(),
          available: true,
        },
      ],
    }),
  );
  renderGate();

  await user.click(
    await screen.findByRole('button', { name: 'Create new data folder…' }),
  );
  expect(toast.error).toHaveBeenCalledWith('Permission denied');

  await user.click(screen.getByRole('button', { name: /Finances/ }));
  expect(toast.error).toHaveBeenCalledWith('Disk unmounted');
});
