import { formatDistanceToNow } from 'date-fns';
import { ArrowRightLeft, FolderOpen, FolderPlus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FolderState } from '@shared/folder';
import { isLanguage } from '@shared/i18n';
import { Button } from '@renderer/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@renderer/components/ui/card';
import { runFolderAction } from '@renderer/lib/folder';
import { dateFnsLocale } from '@renderer/lib/format';
import { cn } from '@renderer/lib/utils';

type StartState = Extract<FolderState, { kind: 'none' }>;

/** Start screen shown when no data folder is open. */
export function StartScreen({
  state,
}: {
  state: StartState;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const locale = dateFnsLocale(
    isLanguage(i18n.language) ? i18n.language : 'en',
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">{t('common.appName')}</CardTitle>
          <CardDescription>{t('folder.start.title')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <Button
              variant="default"
              className="justify-start"
              onClick={() => runFolderAction(window.api.folder.create())}
            >
              <FolderPlus className="size-4" />
              {t('folder.start.create')}
            </Button>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => runFolderAction(window.api.folder.open())}
            >
              <FolderOpen className="size-4" />
              {t('folder.start.open')}
            </Button>
            {state.hasLegacy && (
              <Button
                variant="outline"
                className="justify-start"
                onClick={() =>
                  runFolderAction(window.api.folder.migrateLegacy())
                }
              >
                <ArrowRightLeft className="size-4" />
                {t('folder.start.migrate')}
              </Button>
            )}
          </div>

          {state.recents.length > 0 && (
            <div className="flex flex-col gap-2">
              <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {t('folder.start.recent')}
              </h2>
              <ul className="flex flex-col gap-1">
                {state.recents.map((entry) => {
                  const openedDate = new Date(entry.lastOpenedAt);
                  const relative = Number.isNaN(openedDate.getTime())
                    ? ''
                    : formatDistanceToNow(openedDate, {
                        addSuffix: true,
                        locale,
                      });
                  return (
                    <li
                      key={entry.path}
                      className="flex items-center gap-1 rounded-md border px-2 py-1.5"
                    >
                      <button
                        type="button"
                        disabled={!entry.available}
                        onClick={() =>
                          runFolderAction(
                            window.api.folder.openRecent(entry.path),
                          )
                        }
                        className={cn(
                          'flex min-w-0 flex-1 flex-col text-left',
                          entry.available
                            ? 'cursor-pointer hover:opacity-80'
                            : 'cursor-not-allowed text-muted-foreground opacity-50',
                        )}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium">
                            {entry.name}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {entry.available
                              ? relative
                              : t('folder.start.unavailable')}
                          </span>
                        </div>
                        <span className="truncate text-xs text-muted-foreground">
                          {entry.path}
                        </span>
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="shrink-0 text-muted-foreground"
                        aria-label={t('folder.start.remove')}
                        onClick={() =>
                          runFolderAction(
                            window.api.folder.removeRecent(entry.path),
                          )
                        }
                      >
                        <X className="size-4" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
