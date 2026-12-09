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

/** Default root directory for automatic and manual backups (created on demand). */
export function defaultBackupDir(): string {
  return join(userDataPath(), 'backups');
}

/** Path to the per-install backup preferences file in Electron userData. */
export function backupConfigPath(): string {
  return join(userDataPath(), 'backup-config.json');
}

/** Root directory for temporary extracted databases during restore inspection. */
export function inspectWorkRoot(): string {
  return join(userDataPath(), 'restore-inspect');
}
