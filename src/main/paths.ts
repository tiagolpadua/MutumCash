import { join } from 'path';
import { app } from 'electron';
import { is } from '@electron-toolkit/utils';

export function dbPath(): string {
  return join(app.getPath('userData'), 'mutumcash.db');
}

export function migrationsPath(): string {
  return is.dev
    ? join(app.getAppPath(), 'drizzle')
    : join(process.resourcesPath, 'drizzle');
}

/** Path to the persisted theme preference file in Electron userData. */
export function themePath(): string {
  return join(app.getPath('userData'), 'theme.json');
}
