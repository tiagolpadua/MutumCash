import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AppError } from '@shared/errors';
import type { BackupInspectionSummary } from '@shared/schemas/backup';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { Button } from '@renderer/components/ui/button';
import { Label } from '@renderer/components/ui/label';
import { Separator } from '@renderer/components/ui/separator';
import { Switch } from '@renderer/components/ui/switch';
import {
  BACKUP_QUERY_KEYS,
  unwrap,
  useBackupConfig,
  useBackupList,
  useBackupStatus,
} from '@renderer/lib/backup';
import { useFolderState } from '@renderer/lib/folder';
import { formatBytes, formatDateTime } from '@renderer/lib/format';
import { translateKey } from '@renderer/lib/i18n';
import { useFormatting } from '@renderer/lib/settings';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function BackupSection(): React.JSX.Element {
  const { t } = useTranslation();
  const { locale } = useFormatting();
  const queryClient = useQueryClient();
  const folder = useFolderState();
  const list = useBackupList();
  const config = useBackupConfig();
  const status = useBackupStatus();

  const [busy, setBusy] = useState(false);
  const [inspection, setInspection] = useState<BackupInspectionSummary | null>(
    null,
  );

  const folderName = folder?.kind === 'open' ? folder.name : '';
  const backups = list.data?.backups ?? [];
  const autoBackups = backups.filter((b) => b.kind === 'auto');
  const lastAuto = status.data?.lastAuto ?? null;
  const lastAutoAt =
    lastAuto?.ok === true ? lastAuto.at : (autoBackups[0]?.createdAt ?? null);

  const dirMissingError =
    list.error instanceof AppError &&
    list.error.key === 'errors.backupDirMissing'
      ? list.error.message
      : null;
  const autoFailureMessage =
    lastAuto && !lastAuto.ok
      ? (translateKey(lastAuto.key, lastAuto.params) ?? t('backup.autoFailed'))
      : null;
  const warningReason = dirMissingError ?? autoFailureMessage;

  const invalidateAll = (): void => {
    for (const queryKey of BACKUP_QUERY_KEYS) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };

  async function handleToggleAuto(checked: boolean): Promise<void> {
    if (!config.data) return;
    setBusy(true);
    try {
      unwrap(
        await window.api.backup.setConfig({
          backupDir: config.data.backupDir,
          autoBackup: checked,
        }),
      );
      invalidateAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePickFolder(): Promise<void> {
    setBusy(true);
    try {
      const updated = unwrap(await window.api.backup.pickFolder());
      if (updated) invalidateAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUseDefault(): Promise<void> {
    if (!config.data) return;
    setBusy(true);
    try {
      unwrap(
        await window.api.backup.setConfig({
          backupDir: null,
          autoBackup: config.data.autoBackup,
        }),
      );
      invalidateAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAs(): Promise<void> {
    setBusy(true);
    try {
      const result = unwrap(await window.api.backup.saveAs());
      if (result) {
        toast.success(t('backup.saved', { path: result.path }));
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleInspect(
    arg: { path: string } | { pick: true },
  ): Promise<void> {
    setBusy(true);
    try {
      const summary = unwrap(await window.api.backup.inspect(arg));
      if (summary) setInspection(summary);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRestore(): Promise<void> {
    if (!inspection) return;
    const token = inspection.token;
    setInspection(null);
    setBusy(true);
    try {
      const res = unwrap(await window.api.backup.restore(token));
      toast.success(
        t('backup.restored', { date: formatDateTime(res.createdAt, locale) }),
      );
      void queryClient.invalidateQueries({ queryKey: ['backups'] });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const displayDir = list.data?.dir ?? config.data?.backupDir ?? '';
  const isDefaultDir =
    list.data?.isDefaultDir ?? config.data?.backupDir === null;

  const confirmDescription = inspection
    ? (() => {
        const date = formatDateTime(inspection.manifest.createdAt, locale);
        const base = t('backup.restoreConfirm', {
          folder: folderName || inspection.manifest.folderName,
          date,
          accounts: inspection.counts.accounts,
          transactions: inspection.counts.transactions,
        });
        return inspection.sameFolder
          ? base
          : `${base} ${t('backup.otherFolderWarning', {
              name: inspection.manifest.folderName,
            })}`;
      })()
    : '';

  return (
    <section className="flex flex-col gap-5">
      <Separator />
      <h2 className="text-lg font-semibold">{t('backup.title')}</h2>

      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="backup-auto">{t('backup.automatic')}</Label>
          <p className="text-xs text-muted-foreground">
            {lastAutoAt
              ? t('backup.autoSummary', {
                  last: formatDateTime(lastAutoAt, locale),
                  count: autoBackups.length,
                })
              : t('backup.autoNone')}
          </p>
        </div>
        <Switch
          id="backup-auto"
          checked={config.data?.autoBackup ?? true}
          disabled={!config.data || busy}
          onCheckedChange={(checked) => void handleToggleAuto(checked)}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t('backup.folderLabel')}</Label>
        {displayDir && (
          <p className="break-all font-mono text-xs text-muted-foreground">
            {displayDir}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void handlePickFolder()}
          >
            {t('backup.changeFolder')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || isDefaultDir || !config.data}
            onClick={() => void handleUseDefault()}
          >
            {t('backup.useDefault')}
          </Button>
        </div>
      </div>

      {warningReason && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{t('backup.dirWarning', { message: warningReason })}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => void handleSaveAs()}
        >
          {t('backup.backupNow')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void handleInspect({ pick: true })}
        >
          {t('backup.restoreFromFile')}
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">
          {folderName
            ? t('backup.recentOf', { folder: folderName })
            : t('backup.recentTitle')}
        </h3>
        {backups.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('backup.empty')}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {backups.map((entry) => (
              <li
                key={entry.path}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span className="font-medium">
                    {formatDateTime(entry.createdAt, locale)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(`backup.kind.${entry.kind}`)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatBytes(entry.sizeBytes, locale)}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleInspect({ path: entry.path })}
                >
                  {t('backup.restore')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={inspection !== null}
        onOpenChange={(open) => {
          if (!open) setInspection(null);
        }}
        title={t('backup.restoreTitle')}
        description={confirmDescription}
        confirmLabel={t('backup.restore')}
        onConfirm={() => void handleConfirmRestore()}
      />
    </section>
  );
}
