import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useBackupInvalidation, useBackupStatus } from '@renderer/lib/backup';
import { useFolderState } from '@renderer/lib/folder';
import { translateKey } from '@renderer/lib/i18n';

/**
 * Mounted once next to `<Toaster />`: invalidates backup queries on main/folder
 * events and shows a warning toast at most once per folder session if automatic
 * backup fails.
 */
export function BackupNotices(): null {
  const { t } = useTranslation();
  useBackupInvalidation();
  const status = useBackupStatus();
  const folder = useFolderState();
  const folderKey = folder?.kind === 'open' ? folder.path : null;
  const shownForRef = useRef<string | null | undefined>(undefined);

  const lastAuto = status.data?.lastAuto;
  useEffect(() => {
    if (folder === undefined || !lastAuto || lastAuto.ok) return;
    if (shownForRef.current === folderKey) return;
    shownForRef.current = folderKey;
    const message =
      translateKey(lastAuto.key, lastAuto.params) ?? t('backup.autoFailed');
    toast.warning(message);
  }, [lastAuto, folder, folderKey, t]);

  return null;
}
