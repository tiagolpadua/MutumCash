import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SettingsFields } from '@renderer/components/SettingsFields';
import { setLanguage } from '@renderer/lib/i18n';
import { SettingsRoute } from '@renderer/routes/settings';
import { WelcomeRoute } from '@renderer/routes/welcome';
import { BRL, withSettings } from './wrap';

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn<(m: string) => void>(),
    success: vi.fn<(m: string) => void>(),
  },
}));

const invoke = vi.fn<(name: string, input: unknown) => Promise<unknown>>();

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  Element.prototype.scrollIntoView = (): void => {};
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      invoke,
      onDataChanged: vi.fn<() => () => void>(() => () => {}),
      folder: {
        state: vi.fn<() => Promise<unknown>>(() =>
          Promise.resolve({
            kind: 'open',
            name: 'Finances',
            path: '/tmp/finances',
            status: { state: 'saved', at: '2026-12-08T12:00:00.000Z' },
            conflictCopies: [],
          }),
        ),
        onChanged: vi.fn<() => () => void>(() => () => {}),
      },
      backup: {
        status: vi.fn<() => Promise<unknown>>(() =>
          Promise.resolve({ ok: true, data: { lastAuto: null } }),
        ),
        getConfig: vi.fn<() => Promise<unknown>>(() =>
          Promise.resolve({
            ok: true,
            data: { backupDir: null, autoBackup: true },
          }),
        ),
        setConfig: vi.fn<() => Promise<unknown>>(),
        pickFolder: vi.fn<() => Promise<unknown>>(),
        saveAs: vi.fn<() => Promise<unknown>>(),
        inspect: vi.fn<() => Promise<unknown>>(),
        restore: vi.fn<() => Promise<unknown>>(),
        onChanged: vi.fn<() => () => void>(() => () => {}),
      },
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  setLanguage('en');
});

function withClient(ui: React.ReactNode): React.JSX.Element {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

function fail(key: string): unknown {
  return {
    ok: false,
    error: { code: 'CONFLICT', key, params: {}, message: 'english' },
  };
}

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  field: RegExp,
  option: RegExp,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}

test('Welcome starts from the OS locale and switches language live', async () => {
  vi.stubGlobal('navigator', {
    languages: ['pt-BR'],
    language: 'pt-BR',
  });
  invoke.mockResolvedValue({ ok: true, data: BRL });
  const user = userEvent.setup();
  render(withClient(<WelcomeRoute />));
  expect(screen.getByText('Suas finanças, no seu computador.')).toBeVisible();
  expect(screen.getByText(/R\$\s?1\.234,56/)).toBeVisible();

  await pick(user, /Idioma/, /Español/);
  expect(screen.getByText('Tus finanzas, en tu computadora.')).toBeVisible();

  await pick(user, /País/, /^México/);
  expect(screen.getByLabelText('Moneda')).toHaveTextContent(/MXN — /);
  expect(screen.getByText(/\$1,234\.56/)).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Continuar' }));
  expect(invoke).toHaveBeenCalledWith('settings.initialize', {
    language: 'es',
    region: 'MX',
    currency: 'MXN',
  });
});

test('fields fall back to the code when Intl cannot name it', () => {
  render(
    <SettingsFields
      value={{ language: 'en', region: 'US', currency: 'USD' }}
      onChange={vi.fn<() => void>()}
    />,
  );
  expect(screen.getByText('Example: $1,234.56')).toBeVisible();
  expect(screen.getByLabelText('Currency')).toHaveTextContent(
    'USD — US Dollar',
  );
});

test('Settings saves changes and shows the success toast', async () => {
  invoke.mockResolvedValue({ ok: true, data: { ...BRL, language: 'en' } });
  const user = userEvent.setup();
  setLanguage('pt-BR');
  const Wrapper = withSettings();
  render(
    withClient(
      <Wrapper>
        <SettingsRoute />
      </Wrapper>,
    ),
  );
  const save = screen.getByRole('button', { name: /Salvar alterações/ });
  expect(save).toBeDisabled();
  await pick(user, /Idioma/, /English/);
  await user.click(screen.getByRole('button', { name: /Salvar alterações/ }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('settings.update', {
      language: 'en',
      region: 'BR',
      currency: 'BRL',
    }),
  );
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Settings saved'),
  );
});

test('relabel needs confirmation, then retries with confirmRelabel and no error toast', async () => {
  const user = userEvent.setup();
  invoke.mockImplementation((_name, input) =>
    Promise.resolve(
      (input as { confirmRelabel?: boolean }).confirmRelabel
        ? { ok: true, data: { ...BRL, currency: 'EUR' } }
        : fail('errors.currencyRelabelNeedsConfirmation'),
    ),
  );
  setLanguage('pt-BR');
  const Wrapper = withSettings();
  render(
    withClient(
      <Wrapper>
        <SettingsRoute />
      </Wrapper>,
    ),
  );
  await pick(user, /Moeda/, /EUR — /);
  await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText(/R\$\s?1\.234,56/)).toBeVisible();
  expect(within(dialog).getByText(/€\s?1\.234,56/)).toBeVisible();
  expect(toast.error).not.toHaveBeenCalled();
  await user.click(
    within(dialog).getByRole('button', { name: 'Alterar moeda' }),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith(
      'settings.update',
      expect.objectContaining({ currency: 'EUR', confirmRelabel: true }),
    ),
  );
});

test('a blocked currency change toasts and resets only the currency', async () => {
  const user = userEvent.setup();
  invoke.mockResolvedValue(fail('errors.currencyChangeBlocked'));
  setLanguage('pt-BR');
  const Wrapper = withSettings();
  render(
    withClient(
      <Wrapper>
        <SettingsRoute />
      </Wrapper>,
    ),
  );
  await pick(user, /Idioma/, /English/);
  await pick(user, /Moeda/, /JPY — /);
  await user.click(screen.getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText('Moeda')).toHaveTextContent(/BRL — /);
  expect(screen.getByLabelText('Idioma')).toHaveTextContent(/English/);
});

test('Welcome refreshes settings when they were already initialized', async () => {
  invoke.mockImplementation((name) =>
    Promise.resolve(
      name === 'settings.initialize'
        ? fail('errors.settingsAlreadyInitialized')
        : { ok: true, data: BRL },
    ),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <WelcomeRoute />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['settings'] }),
  );
  expect(toast.error).not.toHaveBeenCalled();
});

test('Welcome falls back to US when the OS region is not a known country', async () => {
  vi.stubGlobal('navigator', { languages: ['en-ZZ'], language: 'en-ZZ' });
  invoke.mockResolvedValue({ ok: true, data: BRL });
  const user = userEvent.setup();
  render(withClient(<WelcomeRoute />));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(invoke).toHaveBeenCalledWith('settings.initialize', {
    language: 'en',
    region: 'US',
    currency: 'USD',
  });
});
