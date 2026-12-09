import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ThemeSource } from '@shared/theme';
import {
  loadTheme,
  registerThemeIpc,
  saveTheme,
  windowBackground,
} from '../../src/main/theme';

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mutum-theme-'));
  file = join(dir, 'theme.json');
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function setupIpc(
  initial: ThemeSource,
  save: (s: ThemeSource) => void = vi.fn<(s: ThemeSource) => void>(),
) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const native = { themeSource: initial };
  registerThemeIpc(
    { handle: (ch, fn) => void handlers.set(ch, fn as never) },
    { native, save },
  );
  return { handlers, native, save };
}

test('loadTheme returns system when file does not exist', () => {
  expect(loadTheme(join(dir, 'nope.json'))).toBe('system');
});

test.each(['', 'not json', '{"source":"blue"}', '{"source":1}', '[]'])(
  'loadTheme returns system for invalid content: %s',
  (content) => {
    writeFileSync(file, content);
    expect(loadTheme(file)).toBe('system');
  },
);

test.each(['system', 'light', 'dark'] as const)(
  'saveTheme + loadTheme round-trip: %s',
  (s) => {
    saveTheme(file, s);
    expect(loadTheme(file)).toBe(s);
  },
);

test('windowBackground', () => {
  expect(windowBackground(false)).toBe('#ffffff');
  expect(windowBackground(true)).toBe('#0a0a0a');
});

test('theme:get returns current themeSource', async () => {
  const { handlers } = setupIpc('dark');
  expect(await handlers.get('theme:get')!({})).toBe('dark');
});

test('theme:set applies and saves', async () => {
  const { handlers, native, save } = setupIpc('system');
  await handlers.get('theme:set')!({}, 'light');
  expect(native.themeSource).toBe('light');
  expect(save).toHaveBeenCalledWith('light');
});

test('theme:set rejects invalid value without changing anything', async () => {
  const { handlers, native, save } = setupIpc('dark');
  await expect(async () =>
    handlers.get('theme:set')!({}, 'blue'),
  ).rejects.toThrow('invalid theme source');
  expect(native.themeSource).toBe('dark');
  expect(save).not.toHaveBeenCalled();
});

test('theme:set keeps applied theme if saving fails', async () => {
  const { handlers, native } = setupIpc('system', () => {
    throw new Error('EACCES');
  });
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(handlers.get('theme:set')!({}, 'dark')).resolves.toBeUndefined();
  expect(native.themeSource).toBe('dark');
  expect(err).toHaveBeenCalled();
});
