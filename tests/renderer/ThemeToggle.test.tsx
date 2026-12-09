import { render, screen } from '@testing-library/react';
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
  expect(
    await screen.findByRole('button', { name: 'Theme: Dark' }),
  ).toBeInTheDocument();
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
  get.mockResolvedValue('system');
  set.mockRejectedValue(new Error('x'));
  render(<ThemeToggle />);
  await user.click(
    await screen.findByRole('button', { name: 'Theme: System' }),
  );
  await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }));
  expect(
    await screen.findByRole('button', { name: 'Theme: System' }),
  ).toBeInTheDocument();
  expect(toast.error).toHaveBeenCalledWith('Could not change the theme');
});
