import { Loader2 } from 'lucide-react';
import { useLayoutEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@renderer/components/ui/button';
import { setLanguage } from '@renderer/lib/i18n';
import { SettingsProvider, useSettingsQuery } from '@renderer/lib/settings';
import { WelcomeRoute } from '@renderer/routes/welcome';

export function Splash(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <output
      aria-label={t('common.loading')}
      className="flex h-screen flex-col items-center justify-center gap-4"
    >
      <span className="text-2xl font-semibold">{t('common.appName')}</span>
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
    </output>
  );
}

/** Loads settings first: splash, error screen, Welcome (no settings yet) or the app. */
export function StartupGate({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { data, isPending, isError, refetch } = useSettingsQuery();

  useLayoutEffect(() => {
    if (data) setLanguage(data.language);
  }, [data]);

  if (isPending) return <Splash />;
  if (isError && data === undefined) {
    return (
      <div
        role="alert"
        className="flex h-screen flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <h1 className="text-xl font-semibold">{t('startup.errorTitle')}</h1>
        <p className="text-muted-foreground">{t('startup.errorHint')}</p>
        <Button onClick={() => void refetch()}>{t('common.retry')}</Button>
      </div>
    );
  }
  if (data === null) return <WelcomeRoute />;
  return <SettingsProvider settings={data}>{children}</SettingsProvider>;
}
