import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FolderStatus } from '@renderer/components/FolderStatus';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { setLanguage } from '@renderer/lib/i18n';
import type { FolderState, SyncStatus } from '@shared/folder';

vi.mock('sonner', () => ({
  toast: { error: vi.fn<(msg: string) => void>() },
}));

type Listener = (s: FolderState) => void;

let listeners: Listener[] = [];
const stateMock = vi.fn<() => Promise<FolderState>>();
const revealMock = vi.fn<() => Promise<void>>();
const publishNowMock = vi.fn<() => Promise<void>>();
const resolveConflictMock =
  vi.fn<(choice: 'useFolder' | 'keepMine') => Promise<void>>();
const onChangedMock = vi.fn<(cb: Listener) => () => void>((cb) => {
  listeners.push(cb);
  return () => {
    listeners = listeners.filter((item) => item !== cb);
  };
});

function makeOpen(
  status: SyncStatus,
  overrides: Partial<Extract<FolderState, { kind: 'open' }>> = {},
): FolderState {
  return {
    kind: 'open',
    name: 'Finances',
    path: '/Users/tiago/OneDrive/Finances',
    status,
    conflictCopies: [],
    ...overrides,
  };
}

function renderStatus(): ReturnType<typeof render> {
  return render(
    <TooltipProvider delayDuration={0}>
      <FolderStatus />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  listeners = [];
  revealMock.mockResolvedValue(undefined);
  publishNowMock.mockResolvedValue(undefined);
  resolveConflictMock.mockResolvedValue(undefined);

  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      folder: {
        state: stateMock,
        reveal: revealMock,
        publishNow: publishNowMock,
        resolveConflict: resolveConflictMock,
        onChanged: onChangedMock,
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  setLanguage('en');
});

test('renders nothing while state is undefined or when no folder is open', async () => {
  stateMock.mockReturnValue(new Promise(() => undefined));
  const { container, rerender } = renderStatus();
  expect(container).toBeEmptyDOMElement();

  act(() => {
    for (const cb of listeners) {
      cb({ kind: 'none', recents: [], hasLegacy: false });
    }
  });
  rerender(
    <TooltipProvider delayDuration={0}>
      <FolderStatus />
    </TooltipProvider>,
  );
  expect(container).toBeEmptyDOMElement();
});

test('saved status shows relative time and refreshes every 10 seconds', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:00:30.000Z'));

  stateMock.mockResolvedValue(
    makeOpen({ state: 'saved', at: '2026-12-09T12:00:00.000Z' }),
  );
  renderStatus();

  await act(async () => {
    await Promise.resolve();
  });

  expect(screen.getByRole('button', { name: 'Finances' })).toBeInTheDocument();
  expect(screen.getByText('saved 30 seconds ago')).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });

  expect(screen.getByText('saved 40 seconds ago')).toBeInTheDocument();
});

test('saving status shows saving label', async () => {
  stateMock.mockResolvedValue(makeOpen({ state: 'saving' }));
  renderStatus();

  expect(
    await screen.findByRole('button', { name: 'Finances' }),
  ).toBeInTheDocument();
  expect(screen.getByText('saving…')).toBeInTheDocument();
});

test('error status shows tooltip with reason and last save time and retries on click', async () => {
  const user = userEvent.setup();
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
  stateMock.mockResolvedValue(
    makeOpen({
      state: 'error',
      reason: 'Permission denied',
      lastSavedAt: fiveMinutesAgo,
    }),
  );
  renderStatus();

  const errorBtn = await screen.findByRole('button', {
    name: "couldn't save to the folder",
  });
  await user.hover(errorBtn);

  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Permission denied');
  expect(tooltip).toHaveTextContent('saved 5 minutes ago');

  await user.click(errorBtn);
  expect(publishNowMock).toHaveBeenCalledTimes(1);
});

test('error status handles null lastSavedAt without crashing', async () => {
  const user = userEvent.setup();
  stateMock.mockResolvedValue(
    makeOpen({
      state: 'error',
      reason: 'Disk offline',
      lastSavedAt: null,
    }),
  );
  renderStatus();

  const errorBtn = await screen.findByRole('button', {
    name: "couldn't save to the folder",
  });
  await user.hover(errorBtn);

  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Disk offline');
});

test('conflict status opens dialog and resolves with keepMine or useFolder', async () => {
  const user = userEvent.setup();
  const folderAt = '2026-12-09T11:30:00.000Z';
  stateMock.mockResolvedValue(
    makeOpen({
      state: 'conflict',
      folderBy: 'WorkMac',
      folderAt,
    }),
  );
  renderStatus();

  const conflictBtn = await screen.findByRole('button', { name: 'conflict' });
  await user.click(conflictBtn);

  const expectedTime = new Date(folderAt).toLocaleString('en');
  expect(
    await screen.findByText(
      `This folder was changed on WorkMac (${expectedTime}) and this computer has changes that weren't saved to the folder.`,
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText('The other version will be kept in the backups folder.'),
  ).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Keep mine' }));
  expect(resolveConflictMock).toHaveBeenCalledWith('keepMine');

  // Reopen and choose useFolder
  await user.click(screen.getByRole('button', { name: 'conflict' }));
  await user.click(
    await screen.findByRole('button', { name: "Use the folder's version" }),
  );
  expect(resolveConflictMock).toHaveBeenCalledWith('useFolder');
});

test('conflict dialog handles null metadata and cancel button', async () => {
  const user = userEvent.setup();
  stateMock.mockResolvedValue(
    makeOpen({
      state: 'conflict',
      folderBy: null,
      folderAt: null,
    }),
  );
  renderStatus();

  await user.click(await screen.findByRole('button', { name: 'conflict' }));
  expect(
    await screen.findByText(
      "This folder was changed on () and this computer has changes that weren't saved to the folder.",
    ),
  ).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(resolveConflictMock).not.toHaveBeenCalled();
});

test('formats relative time using current i18n language and handles invalid dates', async () => {
  setLanguage('pt-BR');
  const thirtySecondsAgo = new Date(Date.now() - 30_000).toISOString();
  stateMock.mockResolvedValue(
    makeOpen({ state: 'saved', at: thirtySecondsAgo }),
  );
  renderStatus();

  expect(await screen.findByText(/salvo há/)).toBeInTheDocument();

  act(() => {
    for (const cb of listeners) {
      cb(makeOpen({ state: 'saved', at: 'not-a-date' }));
    }
  });
  expect(screen.getByText('salvo')).toBeInTheDocument();
});

test('conflict copies warning shows tooltip and reveal action', async () => {
  const user = userEvent.setup();
  stateMock.mockResolvedValue(
    makeOpen(
      { state: 'saved', at: new Date().toISOString() },
      { conflictCopies: ['mutumcash (conflicted copy).json'] },
    ),
  );
  renderStatus();

  const revealBtn = await screen.findByRole('button', {
    name: 'Show in folder',
  });
  await user.hover(revealBtn);
  expect(await screen.findByRole('tooltip')).toHaveTextContent(
    'Found conflict copies created by your sync app',
  );

  await user.click(revealBtn);
  expect(revealMock).toHaveBeenCalledTimes(1);
});

test('clicking folder name reveals folder', async () => {
  const user = userEvent.setup();
  stateMock.mockResolvedValue(
    makeOpen({ state: 'saved', at: new Date().toISOString() }),
  );
  renderStatus();

  await user.click(await screen.findByRole('button', { name: 'Finances' }));
  expect(revealMock).toHaveBeenCalledTimes(1);
});

test('rejected resolveConflict shows error toast', async () => {
  const user = userEvent.setup();
  resolveConflictMock.mockRejectedValueOnce(new Error('SHA-256 mismatch'));
  stateMock.mockResolvedValue(
    makeOpen({
      state: 'conflict',
      folderBy: 'WorkMac',
      folderAt: '2026-12-09T11:30:00.000Z',
    }),
  );
  renderStatus();

  await user.click(await screen.findByRole('button', { name: 'conflict' }));
  await user.click(
    await screen.findByRole('button', { name: "Use the folder's version" }),
  );

  expect(toast.error).toHaveBeenCalledWith('SHA-256 mismatch');
});
