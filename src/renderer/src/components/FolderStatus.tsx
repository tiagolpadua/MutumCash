import { formatDistanceToNowStrict, type Locale } from 'date-fns';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SyncStatus } from '@shared/folder';
import { isLanguage } from '@shared/i18n';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@renderer/components/ui/alert-dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@renderer/components/ui/tooltip';
import { runFolderAction, useFolderState } from '@renderer/lib/folder';
import { dateFnsLocale } from '@renderer/lib/format';

function formatRelative(iso: string | null, locale: Locale): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return formatDistanceToNowStrict(date, { addSuffix: true, locale });
}

function formatAbsolute(iso: string | null, language: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(language);
}

function SavedStatus({
  at,
  locale,
}: {
  at: string;
  locale: Locale;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setTick((n) => n + 1);
    }, 10_000);
    return () => clearInterval(id);
  }, []);

  const ago = formatRelative(at, locale);
  return <span className="truncate">{t('folder.status.saved', { ago })}</span>;
}

function ErrorStatus({
  status,
  locale,
}: {
  status: Extract<SyncStatus, { state: 'error' }>;
  locale: Locale;
}): React.JSX.Element {
  const { t } = useTranslation();
  const ago = formatRelative(status.lastSavedAt, locale);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => runFolderAction(window.api.folder.publishNow())}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate text-destructive hover:underline"
        >
          <TriangleAlert className="size-3.5 shrink-0" />
          <span className="truncate">{t('folder.status.error')}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="flex flex-col gap-0.5">
        <span>{status.reason}</span>
        {ago && <span>{t('folder.status.saved', { ago })}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

function ConflictStatus({
  status,
}: {
  status: Extract<SyncStatus, { state: 'conflict' }>;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);

  const machine = status.folderBy ?? '';
  const time = formatAbsolute(status.folderAt, i18n.language);

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <button
          type="button"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-destructive hover:underline"
        >
          <TriangleAlert className="size-3.5 shrink-0" />
          <span>{t('folder.status.conflict')}</span>
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('folder.status.conflict')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('folder.dialogs.conflict', { machine, time })}
          </AlertDialogDescription>
          <p className="text-sm text-muted-foreground">
            {t('folder.dialogs.loserNote')}
          </p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="outline"
            onClick={() =>
              runFolderAction(window.api.folder.resolveConflict('useFolder'))
            }
          >
            {t('folder.dialogs.useFolder')}
          </AlertDialogAction>
          <AlertDialogAction
            onClick={() =>
              runFolderAction(window.api.folder.resolveConflict('keepMine'))
            }
          >
            {t('folder.dialogs.keepMine')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function StatusLabel({
  status,
  locale,
}: {
  status: SyncStatus;
  locale: Locale;
}): React.JSX.Element {
  const { t } = useTranslation();
  switch (status.state) {
    case 'saved':
      return <SavedStatus at={status.at} locale={locale} />;
    case 'saving':
      return <span className="truncate">{t('folder.status.saving')}</span>;
    case 'error':
      return <ErrorStatus status={status} locale={locale} />;
    case 'conflict':
      return <ConflictStatus status={status} />;
  }
}

/** Sidebar footer indicator showing the open folder name, sync status, and conflict warnings. */
export function FolderStatus(): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const state = useFolderState();

  if (state?.kind !== 'open') return null;

  const locale = dateFnsLocale(
    isLanguage(i18n.language) ? i18n.language : 'en',
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={() => runFolderAction(window.api.folder.reveal())}
          title={t('folder.status.reveal')}
          className="min-w-0 shrink cursor-pointer truncate font-medium text-foreground hover:underline"
        >
          {state.name}
        </button>
        <span aria-hidden="true" className="shrink-0">
          ·
        </span>
        <StatusLabel status={state.status} locale={locale} />
      </div>
      {state.conflictCopies.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => runFolderAction(window.api.folder.reveal())}
              className="inline-flex cursor-pointer items-center gap-1 text-amber-600 hover:underline dark:text-amber-500"
            >
              <TriangleAlert className="size-3.5 shrink-0" />
              <span className="truncate">{t('folder.status.reveal')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('folder.status.conflictCopies')}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
