import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useBackupInvalidation, useBackupStatus } from '@renderer/lib/backup';
import { translateKey } from '@renderer/lib/i18n';

/**
 * Mounted once next to `<Toaster />`: invalidates backup queries on main/folder
 * events and shows a warning toast at most once per session if automatic backup fails.
 */
export function BackupNotices(): null {
  const { t } = useTranslation();
  useBackupInvalidation();
  const status = useBackupStatus();
  const shownRef = useRef(false);

  const lastAuto = status.data?.lastAuto;
  useEffect(() => {
    if (shownRef.current || !lastAuto || lastAuto.ok) return;
    shownRef.current = true;
    const message =
      translateKey(lastAuto.key, lastAuto.params) ?? t('backup.autoFailed');
    toast.warning(message);
  }, [lastAuto, t]);

  return null;
}
