import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppError, type Result } from '@shared/errors';
import { call } from './api';
import { translateKey } from './i18n';

export const BACKUP_QUERY_KEYS = [
  ['backups'],
  ['backupConfig'],
  ['backupStatus'],
] as const;

/** Unwraps an IPC Result or throws a translated AppError matching call(). */
export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    const { code, key, params, message } = result.error;
    const error = new AppError(code, key, params);
    error.message = translateKey(key, params) ?? message;
    throw error;
  }
  return result.data;
}

export function useBackupList() {
  return useQuery({
    queryKey: ['backups'],
    queryFn: () => call('backup.list', {}),
    meta: { silentError: true },
  });
}

export function useBackupConfig() {
  return useQuery({
    queryKey: ['backupConfig'],
    queryFn: async () => unwrap(await window.api.backup.getConfig()),
  });
}

export function useBackupStatus() {
  return useQuery({
    queryKey: ['backupStatus'],
    queryFn: async () => unwrap(await window.api.backup.status()),
    meta: { silentError: true },
  });
}

/** Subscribes to backup:changed and folder:changed to invalidate all backup queries. */
export function useBackupInvalidation(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const invalidate = (): void => {
      for (const queryKey of BACKUP_QUERY_KEYS) {
        void queryClient.invalidateQueries({ queryKey });
      }
    };
    const offBackup = window.api.backup.onChanged(invalidate);
    const offFolder = window.api.folder.onChanged(invalidate);
    return () => {
      offBackup();
      offFolder();
    };
  }, [queryClient]);
}
