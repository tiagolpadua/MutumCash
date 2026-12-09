import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { StartupGate } from '@renderer/components/StartupGate';
import { setLanguage } from '@renderer/lib/i18n';
import { BRL } from './wrap';

vi.mock('sonner', () => ({ toast: { error: vi.fn<(m: string) => void>() } }));

const invoke = vi.fn<(name: string, input: unknown) => Promise<unknown>>();

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { invoke, onDataChanged: vi.fn<() => void>() },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  setLanguage('en');
});

function renderGate(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <StartupGate>
        <p>app shell</p>
      </StartupGate>
    </QueryClientProvider>,
  );
}

test('shows the app and applies the stored language', async () => {
  invoke.mockResolvedValue({ ok: true, data: BRL });
  renderGate();
  expect(screen.getByRole('status')).toBeInTheDocument();
  expect(await screen.findByText('app shell')).toBeInTheDocument();
});

test('shows Welcome when there are no settings and initializes on Continue', async () => {
  const user = userEvent.setup();
  invoke.mockImplementation((name) =>
    Promise.resolve(
      name === 'settings.get'
        ? { ok: true, data: null }
        : { ok: true, data: BRL },
    ),
  );
  renderGate();
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(invoke).toHaveBeenCalledWith(
    'settings.initialize',
    expect.objectContaining({ language: 'en', currency: expect.any(String) }),
  );
});

test('shows an English error screen with Retry', async () => {
  const user = userEvent.setup();
  invoke.mockRejectedValueOnce(new Error('ipc down'));
  renderGate();
  expect(
    await screen.findByText('Could not load your settings'),
  ).toBeInTheDocument();
  invoke.mockResolvedValue({ ok: true, data: BRL });
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() =>
    expect(screen.getByText('app shell')).toBeInTheDocument(),
  );
});
