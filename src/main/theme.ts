import type { IpcMain } from 'electron';
import { readFileSync, writeFileSync } from 'fs';
import { isThemeSource, type ThemeSource } from '@shared/theme';

export const THEME_GET_CHANNEL = 'theme:get';
export const THEME_SET_CHANNEL = 'theme:set';

/** Reads the persisted theme source from disk, defaulting to `'system'`. */
export function loadTheme(file: string): ThemeSource {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'source' in parsed &&
      isThemeSource(parsed.source)
    ) {
      return parsed.source;
    }
  } catch {
    // Missing or corrupt theme file safely falls back to system preference.
  }
  return 'system';
}

/** Persists the selected theme source to disk as JSON. */
export function saveTheme(file: string, source: ThemeSource): void {
  writeFileSync(file, JSON.stringify({ source }));
}

/** Returns the initial BrowserWindow background hex matching the theme colors. */
export function windowBackground(dark: boolean): string {
  return dark ? '#0a0a0a' : '#ffffff';
}

/** Registers `theme:get` and `theme:set` IPC handlers on the main process. */
export function registerThemeIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  deps: {
    native: { themeSource: ThemeSource };
    save: (s: ThemeSource) => void;
  },
): void {
  ipcMain.handle(THEME_GET_CHANNEL, async () => deps.native.themeSource);
  ipcMain.handle(THEME_SET_CHANNEL, async (_event, source: unknown) => {
    if (!isThemeSource(source)) {
      throw new Error('invalid theme source');
    }
    deps.native.themeSource = source;
    try {
      deps.save(source);
    } catch (err) {
      console.error('Failed to persist theme source:', err);
    }
  });
}
