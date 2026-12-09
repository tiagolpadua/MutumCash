import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  call,
  useAccounts,
  useApiMutation,
  useCategories,
  useDataChangedInvalidation,
  useMonthSummary,
  useTransactions,
} from '@renderer/lib/api';
import { i18n, setLanguage } from '@renderer/lib/i18n';
import { AppError } from '@shared/errors';

vi.mock('sonner', () => ({ toast: { error: vi.fn<(msg: string) => void>() } }));

const invoke = vi.fn<(name: string, input: unknown) => Promise<unknown>>();
const onDataChanged = vi.fn<(cb: () => void) => () => void>();

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { invoke, onDataChanged },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

function setup(): {
  client: QueryClient;
  wrapper: (p: { children: ReactNode }) => ReactNode;
} {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe('call', () => {
  test('devolve data quando ok', async () => {
    invoke.mockResolvedValue({ ok: true, data: [1] });
    await expect(call('accounts.list', {})).resolves.toEqual([1]);
    expect(invoke).toHaveBeenCalledWith('accounts.list', {});
  });

  test('lança AppError com o código do erro', async () => {
    invoke.mockResolvedValue({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        key: 'errors.accountNotFound',
        params: {},
        message: 'Account not found',
      },
    });
    await expect(call('accounts.delete', { id: 1 })).rejects.toEqual(
      expect.objectContaining({
        code: 'NOT_FOUND',
        key: 'errors.accountNotFound',
      }),
    );
    await expect(call('accounts.delete', { id: 1 })).rejects.toBeInstanceOf(
      AppError,
    );
  });
});

describe('call translation', () => {
  const failure = {
    ok: false,
    error: {
      code: 'NOT_FOUND',
      key: 'errors.accountNotFound',
      params: {},
      message: 'Account not found',
    },
  };

  test('message is translated into the active language', async () => {
    setLanguage('pt-BR');
    invoke.mockResolvedValue(failure);
    const error = await call('accounts.delete', { id: 1 }).catch(
      (e: unknown) => e as AppError,
    );
    expect((error as AppError).message).toBe(
      i18n.getFixedT('pt-BR')('errors.accountNotFound'),
    );
    expect((error as AppError).message).not.toBe('Account not found');
    expect((error as AppError).key).toBe('errors.accountNotFound');
    setLanguage('en');
  });

  test('unknown key falls back to the server message', async () => {
    invoke.mockResolvedValue({
      ok: false,
      error: { ...failure.error, key: 'errors.fromTheFuture', message: 'Boom' },
    });
    await expect(call('accounts.delete', { id: 1 })).rejects.toThrow('Boom');
  });
});

describe('queries', () => {
  beforeEach(() => {
    invoke.mockResolvedValue({ ok: true, data: [] });
  });

  test('useAccounts repassa includeArchived', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useAccounts(true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invoke).toHaveBeenCalledWith('accounts.list', {
      includeArchived: true,
    });
  });

  test('useCategories só manda kind quando informado', async () => {
    const { wrapper } = setup();
    const a = renderHook(() => useCategories('income'), { wrapper });
    const b = renderHook(() => useCategories(), { wrapper });
    await waitFor(() => expect(a.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(b.result.current.isSuccess).toBe(true));
    expect(invoke).toHaveBeenCalledWith('categories.list', { kind: 'income' });
    expect(invoke).toHaveBeenCalledWith('categories.list', {});
  });

  test('useTransactions e useMonthSummary omitem accountId nulo', async () => {
    const { wrapper } = setup();
    const t = renderHook(() => useTransactions('2026-12', null), { wrapper });
    const s = renderHook(() => useMonthSummary('2026-12', 3), { wrapper });
    await waitFor(() => expect(t.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(s.result.current.isSuccess).toBe(true));
    expect(invoke).toHaveBeenCalledWith('transactions.list', {
      month: '2026-12',
    });
    expect(invoke).toHaveBeenCalledWith('summary.month', {
      month: '2026-12',
      accountId: 3,
    });
  });
});

describe('useApiMutation', () => {
  test('settings.* também invalida settings e categories', async () => {
    invoke.mockResolvedValue({ ok: true, data: {} });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useApiMutation('settings.update'), {
      wrapper,
    });
    await act(() => result.current.mutateAsync({ language: 'en' }));
    expect(spy.mock.calls.map((c) => c[0]?.queryKey)).toEqual([
      ['accounts'],
      ['transactions'],
      ['summary'],
      ['settings'],
      ['categories'],
    ]);
  });

  test('sucesso invalida accounts, transactions e summary', async () => {
    invoke.mockResolvedValue({ ok: true, data: { id: 1 } });
    const { client, wrapper } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const onSuccess = vi.fn<() => void>();
    const { result } = renderHook(
      () => useApiMutation('transactions.togglePaid', { onSuccess }),
      { wrapper },
    );
    await act(() => result.current.mutateAsync({ id: 1 }));
    expect(spy.mock.calls.map((c) => c[0]?.queryKey)).toEqual([
      ['accounts'],
      ['transactions'],
      ['summary'],
    ]);
    expect(onSuccess).toHaveBeenCalled();
  });

  test('erro mostra toast com a mensagem', async () => {
    invoke.mockResolvedValue({
      ok: false,
      error: {
        code: 'VALIDATION',
        key: 'validation.invalidAmount',
        params: {},
        message: 'Invalid amount',
      },
    });
    const { wrapper } = setup();
    const onError = vi.fn<() => void>();
    const { result } = renderHook(
      () => useApiMutation('transactions.delete', { onError }),
      { wrapper },
    );
    await act(async () => {
      await result.current.mutateAsync({ id: 1 }).catch(() => undefined);
    });
    expect(toast.error).toHaveBeenCalledWith('Invalid amount');
    expect(onError).toHaveBeenCalled();
  });
});

test('useDataChangedInvalidation invalida tudo e remove o listener', () => {
  const unsubscribe = vi.fn<() => void>();
  let listener: (() => void) | undefined;
  onDataChanged.mockImplementation((cb) => {
    listener = cb;
    return unsubscribe;
  });
  const { client, wrapper } = setup();
  const spy = vi.spyOn(client, 'invalidateQueries');
  const { unmount } = renderHook(() => useDataChangedInvalidation(), {
    wrapper,
  });
  listener?.();
  expect(spy).toHaveBeenCalledWith();
  unmount();
  expect(unsubscribe).toHaveBeenCalled();
});
