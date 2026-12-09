export const DB_FILE = 'mutumcash.db';
export const MANIFEST_FILE = 'mutumcash.json';
export const LOCK_FILE = 'mutumcash.lock.json';
export const BACKUPS_DIR = 'backups';
export const MACHINE_FILE = 'machine.json';
export const RECENT_FILE = 'recent.json';
export const BEFORE_RESTORE_SUFFIX = '.before-restore';

export const MANIFEST_FORMAT = 1;
export const RECENT_MAX = 10;

export const PUBLISH_DEBOUNCE_MS = 5_000;
export const HEARTBEAT_MS = 60_000;
export const STALE_LOCK_MS = 15 * 60_000;
export const RETRY_BASE_MS = 5_000;
export const RETRY_MAX_MS = 300_000;
export const QUIT_TIMEOUT_MS = 10_000;
