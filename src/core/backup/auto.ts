import { AppError } from '@shared/errors';
import type { AutoBackupResult } from '@shared/schemas/backup';
import type { Db } from '../db/client';
import { getSettings } from '../services/settings';
import { createBackup, type BackupFolderRef } from './create';
import { ensureFolderBackupDir, listBackups, rotateBackups } from './folder';
import { backupFileName, uniqueBackupPath } from './names';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CHECK_INTERVAL_MS = 3_600_000;
const AUTO_KEEP_COUNT = 10;

export interface AutoBackupTarget {
  db: Db;
  backupDir: string;
  folder: BackupFolderRef;
}

export type { AutoBackupResult };

function toFailureResult(err: unknown, at: Date): AutoBackupResult {
  if (err instanceof AppError) {
    return {
      ok: false,
      key: err.key,
      params: err.params,
      at: at.toISOString(),
    };
  }
  return {
    ok: false,
    key: 'errors.unexpected',
    params: {},
    at: at.toISOString(),
  };
}

/**
 * Run a single automatic daily backup check for `target`.
 * Returns `null` when the folder is not onboarded or already has an auto
 * backup within the last 24 hours (a future-dated backup is treated as stale).
 */
export function runAutoBackupOnce(
  target: AutoBackupTarget,
  opts: { appVersion: string; now: () => Date },
): AutoBackupResult | null {
  const now = opts.now();
  try {
    if (!getSettings(target.db)) return null;

    const entries = listBackups(target.backupDir, target.folder.id);
    // Future-dated autos (clock skew) are ignored: the newest auto at or before
    // `now` decides, so a future file cannot make every hourly tick due.
    const newestPastAuto = entries.find(
      (entry) =>
        entry.kind === 'auto' && Date.parse(entry.createdAt) <= now.getTime(),
    );
    if (newestPastAuto) {
      const ageMs = now.getTime() - Date.parse(newestPastAuto.createdAt);
      if (ageMs < DAY_MS) {
        return null;
      }
    }

    const dir = ensureFolderBackupDir(target.backupDir, target.folder.id);
    const outPath = uniqueBackupPath(dir, backupFileName('auto', now));
    const result = createBackup(target.db, {
      outPath,
      kind: 'auto',
      appVersion: opts.appVersion,
      folder: target.folder,
      now,
    });
    rotateBackups(dir, AUTO_KEEP_COUNT);

    return {
      ok: true,
      path: result.path,
      at: result.createdAt,
    };
  } catch (err) {
    return toFailureResult(err, now);
  }
}

/**
 * Start a periodic automatic backup scheduler that runs immediately and then
 * every `intervalMs` (default 1 hour). Errors inside a tick are reported via
 * `onResult` and never stop the timer.
 */
export function startAutoBackup(opts: {
  getTarget: () => AutoBackupTarget | null;
  appVersion: string;
  now: () => Date;
  intervalMs?: number;
  onResult: (r: AutoBackupResult) => void;
}): { stop(): void; checkNow(): void } {
  let stopped = false;

  const tick = (): void => {
    if (stopped) return;
    let result: AutoBackupResult | null;
    try {
      const target = opts.getTarget();
      if (!target) return;
      result = runAutoBackupOnce(target, {
        appVersion: opts.appVersion,
        now: opts.now,
      });
    } catch (err) {
      result = toFailureResult(err, opts.now());
    }
    if (result) {
      opts.onResult(result);
    }
  };

  tick();
  const timer = setInterval(tick, opts.intervalMs ?? DEFAULT_CHECK_INTERVAL_MS);

  return {
    stop(): void {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
    checkNow(): void {
      tick();
    },
  };
}
