import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  buildFormatting,
  useFormatting,
  useSettingsQuery,
} from '@renderer/lib/settings';
import { BRL, withSettings } from './wrap';

const invoke = vi.fn<(name: string, input: unknown) => Promise<unknown>>();

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { invoke, onDataChanged: vi.fn<() => void>() },
  });
});

describe('useFormatting', () => {
  test('formats money, dates and months for the settings locale', () => {
    const { result } = renderHook(() => useFormatting(), {
      wrapper: withSettings(),
    });
    expect(result.current.locale).toBe('pt-BR');
    expect(result.current.formatMoney(123_456)).toBe('R$ 1.234,56');
    expect(result.current.formatDate('2026-12-08')).toBe('08/12/2026');
    expect(result.current.formatMonthLabel('2026-12')).toBe('dezembro de 2026');
  });

  test('language and region combine into the locale', () => {
    const f = buildFormatting({
      language: 'es',
      region: 'MX',
      currency: 'MXN',
      minorDigits: 2,
    });
    expect(f.locale).toBe('es-MX');
    expect(f.formatMonthLabel('2026-12')).toBe('diciembre de 2026');
  });

  test('throws outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useFormatting())).toThrow(/SettingsProvider/);
  });
});

describe('useSettingsQuery', () => {
  test('loads settings.get', async () => {
    invoke.mockResolvedValue({ ok: true, data: BRL });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSettingsQuery(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(BRL);
    expect(invoke).toHaveBeenCalledWith('settings.get', {});
  });
});
