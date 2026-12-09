import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppError } from '@shared/errors';
import { matchLanguage } from '@shared/i18n';
import {
  defaultCurrencyForRegion,
  isRegion,
  regionFromLocale,
} from '@shared/regions';
import {
  SettingsFields,
  type SettingsValue,
} from '@renderer/components/SettingsFields';
import { Button } from '@renderer/components/ui/button';
import { useApiMutation } from '@renderer/lib/api';
import { setLanguage } from '@renderer/lib/i18n';

const ALREADY_INITIALIZED = 'errors.settingsAlreadyInitialized';

function osDefaults(): SettingsValue {
  const preferred = navigator.languages.length
    ? navigator.languages
    : [navigator.language];
  const code = regionFromLocale(navigator.language);
  const region = code && isRegion(code) ? code : 'US';
  return {
    language: matchLanguage(preferred),
    region,
    currency: defaultCurrencyForRegion(region),
  };
}

/** First-run screen: language, country and currency, pre-filled from the OS. */
export function WelcomeRoute(): React.JSX.Element {
  const { t } = useTranslation();
  const [value, setValue] = useState<SettingsValue>(osDefaults);
  useLayoutEffect(() => setLanguage(value.language), [value.language]);
  const queryClient = useQueryClient();
  const initialize = useApiMutation('settings.initialize', {
    silentKeys: [ALREADY_INITIALIZED],
    onError: async (err) => {
      // Settings exist already (e.g. another window): let the gate move on.
      if (err instanceof AppError && err.key === ALREADY_INITIALIZED) {
        await queryClient.invalidateQueries({ queryKey: ['settings'] });
      }
    },
  });

  return (
    <div className="flex h-screen flex-col items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col gap-6">
        <div className="text-center">
          <h1 className="text-3xl font-semibold">{t('common.appName')}</h1>
          <p className="text-muted-foreground">{t('onboarding.tagline')}</p>
        </div>
        <SettingsFields
          value={value}
          syncCurrencyWithRegion
          onChange={setValue}
        />
        <Button
          className="self-end"
          disabled={initialize.isPending}
          onClick={() => initialize.mutate(value)}
        >
          {t('onboarding.continue')}
        </Button>
      </div>
    </div>
  );
}
