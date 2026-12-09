import { useTranslation } from 'react-i18next';

/** Placeholder; Task 6 builds the real Settings screen. */
export function SettingsRoute(): React.JSX.Element {
  const { t } = useTranslation();
  return <h1 className="text-xl font-semibold">{t('settings.title')}</h1>;
}
