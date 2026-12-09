import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslation } from 'react-i18next';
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

function Shell(): React.JSX.Element {
  const { t } = useTranslation();
  return <p>app shell: {t('settings.title')}</p>;
}

function renderGate(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <StartupGate>
        <Shell />
      </StartupGate>
    </QueryClientProvider>,
  );
  return client;
}

test('shows the app and applies the stored language', async () => {
  invoke.mockResolvedValue({ ok: true, data: BRL });
  renderGate();
  expect(screen.getByRole('status')).toBeInTheDocument();
  expect(
    await screen.findByText('app shell: Configurações'),
  ).toBeInTheDocument();
});

test('follows a language change in the settings query after mount', async () => {
  invoke.mockResolvedValue({ ok: true, data: BRL });
  const client = renderGate();
  await screen.findByText('app shell: Configurações');
  act(() => client.setQueryData(['settings'], { ...BRL, language: 'es' }));
  expect(await screen.findByText('app shell: Ajustes')).toBeInTheDocument();
});

test('keeps the app mounted when a background refetch fails', async () => {
  invoke.mockResolvedValue({ ok: true, data: BRL });
  const client = renderGate();
  await screen.findByText('app shell: Configurações');
  invoke.mockRejectedValue(new Error('ipc down'));
  await act(() => client.invalidateQueries({ queryKey: ['settings'] }));
  expect(screen.getByText('app shell: Configurações')).toBeInTheDocument();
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
    expect(screen.getByText(/app shell/)).toBeInTheDocument(),
  );
});
