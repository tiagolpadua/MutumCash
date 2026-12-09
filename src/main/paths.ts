import { join } from 'path';
import { app } from 'electron';
import { is } from '@electron-toolkit/utils';

/** Path to Electron's per-user data directory (`machine.json`, `recent.json`, caches). */
export function userDataPath(): string {
  return app.getPath('userData');
}

export function migrationsPath(): string {
  return is.dev
    ? join(app.getAppPath(), 'drizzle')
    : join(process.resourcesPath, 'drizzle');
}

/** Path to the persisted theme preference file in Electron userData. */
export function themePath(): string {
  return join(userDataPath(), 'theme.json');
}
