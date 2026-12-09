import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { matchLanguage } from '@shared/i18n';
import { defaultCurrencyForRegion, regionFromLocale } from '@shared/regions';
import { Button } from '@renderer/components/ui/button';
import { useApiMutation } from '@renderer/lib/api';
import { setLanguage } from '@renderer/lib/i18n';

/** Placeholder first-run screen; Task 6 replaces it with the real Welcome. */
export function WelcomeRoute(): React.JSX.Element {
  const { t } = useTranslation();
  const initialize = useApiMutation('settings.initialize');
  const preferred = navigator.languages.length
    ? navigator.languages
    : [navigator.language];
  const language = matchLanguage(preferred);
  const region = regionFromLocale(preferred[0] ?? '') ?? 'US';
  useEffect(() => setLanguage(language), [language]);

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-4">
      <h1 className="text-3xl font-semibold">{t('common.appName')}</h1>
      <p className="text-muted-foreground">{t('welcome.tagline')}</p>
      <Button
        disabled={initialize.isPending}
        onClick={() =>
          initialize.mutate({
            language,
            region,
            currency: defaultCurrencyForRegion(region),
          })
        }
      >
        {t('welcome.continue')}
      </Button>
    </div>
  );
}
