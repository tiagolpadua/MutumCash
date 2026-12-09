import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formattingLocale } from '@shared/i18n';
import { formatMoney } from '@shared/money';
import { AppError } from '@shared/errors';
import { BackupSection } from '@renderer/components/BackupSection';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import {
  SettingsFields,
  type SettingsValue,
} from '@renderer/components/SettingsFields';
import { Button } from '@renderer/components/ui/button';
import { useApiMutation } from '@renderer/lib/api';
import { i18n, setLanguage } from '@renderer/lib/i18n';
import { useFormatting } from '@renderer/lib/settings';

const RELABEL = 'errors.currencyRelabelNeedsConfirmation';
const BLOCKED = 'errors.currencyChangeBlocked';

export function SettingsRoute(): React.JSX.Element {
  const { t } = useTranslation();
  const saved = useFormatting();
  const savedValue: SettingsValue = {
    language: saved.language,
    region: saved.region,
    currency: saved.currency,
  };
  const [draft, setDraft] = useState<SettingsValue>(savedValue);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const update = useApiMutation('settings.update', {
    silentKeys: [RELABEL],
    onSuccess: (data) => {
      setLanguage(data.language);
      toast.success(i18n.t('settings.saved'));
    },
    onError: (err) => {
      if (!(err instanceof AppError)) return;
      if (err.key === RELABEL) setConfirmOpen(true);
      else if (err.key === BLOCKED) {
        setDraft((d) => ({ ...d, currency: saved.currency }));
      }
    },
  });

  const dirty =
    draft.language !== saved.language ||
    draft.region !== saved.region ||
    draft.currency !== saved.currency;
  const locale = formattingLocale(draft.language, draft.region);
  const sample = (currency: string): string =>
    formatMoney(123456, { currency, locale });

  return (
    <div className="flex max-w-md flex-col gap-6">
      <h1 className="text-xl font-semibold">{t('settings.title')}</h1>
      <SettingsFields value={draft} onChange={setDraft} />
      <Button
        className="self-end"
        disabled={!dirty || update.isPending}
        onClick={() => update.mutate(draft)}
      >
        {t('settings.save')}
      </Button>
      <BackupSection />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('settings.relabelTitle')}
        description={t('settings.relabelBody', {
          before: sample(saved.currency),
          after: sample(draft.currency),
        })}
        confirmLabel={t('settings.relabelConfirm')}
        onConfirm={() => update.mutate({ ...draft, confirmRelabel: true })}
      />
    </div>
  );
}
