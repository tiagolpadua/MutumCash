import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ThemeToggle } from '@renderer/components/ThemeToggle';
import { setLanguage } from '@renderer/lib/i18n';
import type { ThemeSource } from '@shared/theme';

vi.mock('sonner', () => ({ toast: { error: vi.fn<(msg: string) => void>() } }));

const get = vi.fn<() => Promise<ThemeSource>>();
const set = vi.fn<(source: ThemeSource) => Promise<void>>();

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { theme: { get, set } },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  setLanguage('en');
});

test('shows the current theme returned from main', async () => {
  get.mockResolvedValue('dark');
  render(<ThemeToggle />);
  const button = await screen.findByRole('button', { name: 'Theme: Dark' });
  expect(button).toBeInTheDocument();
  expect(button).toHaveAttribute('title', 'Theme');
});

test('choosing Light calls set and updates the label', async () => {
  const user = userEvent.setup();
  get.mockResolvedValue('system');
  set.mockResolvedValue(undefined);
  render(<ThemeToggle />);
  await user.click(
    await screen.findByRole('button', { name: 'Theme: System' }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Light' }));
  expect(set).toHaveBeenCalledWith('light');
  expect(
    await screen.findByRole('button', { name: 'Theme: Light' }),
  ).toBeInTheDocument();
});

test('reverts to previous theme and shows toast if set fails', async () => {
  const user = userEvent.setup();
  let rejectSet!: (err: Error) => void;
  get.mockResolvedValue('system');
  set.mockReturnValue(
    new Promise((_, rej) => {
      rejectSet = rej;
    }),
  );
  render(<ThemeToggle />);
  await user.click(
    await screen.findByRole('button', { name: 'Theme: System' }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }));

  expect(set).toHaveBeenCalledWith('dark');
  expect(
    screen.getByRole('button', { name: 'Theme: Dark' }),
  ).toBeInTheDocument();

  rejectSet(new Error('x'));

  expect(
    await screen.findByRole('button', { name: 'Theme: System' }),
  ).toBeInTheDocument();
  expect(toast.error).toHaveBeenCalledWith('Could not change the theme');
});

test('ignores stale get resolution after user selects a theme and handles get rejection', async () => {
  const user = userEvent.setup();
  let resolveGet!: (value: ThemeSource) => void;
  get.mockReturnValueOnce(
    new Promise((res) => {
      resolveGet = res;
    }),
  );
  set.mockResolvedValue(undefined);

  const { unmount } = render(<ThemeToggle />);
  await user.click(screen.getByRole('button', { name: 'Theme: System' }));
  await user.click(await screen.findByRole('menuitemradio', { name: 'Light' }));

  await act(async () => {
    resolveGet('dark');
    await Promise.resolve();
  });

  expect(
    screen.getByRole('button', { name: 'Theme: Light' }),
  ).toBeInTheDocument();
  unmount();

  get.mockRejectedValueOnce(new Error('get failed'));
  render(<ThemeToggle />);
  expect(
    screen.getByRole('button', { name: 'Theme: System' }),
  ).toBeInTheDocument();
});

test('ignores stale set rejection when a newer selection succeeds', async () => {
  const user = userEvent.setup();
  let rejectFirst!: (err: Error) => void;
  let resolveSecond!: () => void;
  get.mockResolvedValue('system');
  set
    .mockReturnValueOnce(
      new Promise((_, rej) => {
        rejectFirst = rej;
      }),
    )
    .mockReturnValueOnce(
      new Promise((res) => {
        resolveSecond = res;
      }),
    );

  render(<ThemeToggle />);
  await user.click(
    await screen.findByRole('button', { name: 'Theme: System' }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }));

  await user.click(screen.getByRole('button', { name: 'Theme: Dark' }));
  await user.click(await screen.findByRole('menuitemradio', { name: 'Light' }));

  await act(async () => {
    rejectFirst(new Error('stale fail'));
    await Promise.resolve();
  });

  expect(
    screen.getByRole('button', { name: 'Theme: Light' }),
  ).toBeInTheDocument();
  expect(toast.error).not.toHaveBeenCalled();

  await act(async () => {
    resolveSecond();
    await Promise.resolve();
  });

  expect(
    screen.getByRole('button', { name: 'Theme: Light' }),
  ).toBeInTheDocument();
});
