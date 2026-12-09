import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { currentMonth } from '@shared/dates';
import { Button } from '@renderer/components/ui/button';
import { useFormatting } from '@renderer/lib/settings';
import { useUiStore } from '@renderer/stores/ui';

export function MonthPicker(): React.JSX.Element {
  const { t } = useTranslation();
  const { formatMonthLabel } = useFormatting();
  const month = useUiStore((s) => s.month);
  const shiftMonth = useUiStore((s) => s.shiftMonth);
  const setMonth = useUiStore((s) => s.setMonth);

  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="icon"
        aria-label={t('nav.previousMonth')}
        onClick={() => shiftMonth(-1)}
      >
        <ChevronLeft />
      </Button>
      <span className="min-w-44 text-center text-lg font-medium">
        {formatMonthLabel(month)}
      </span>
      <Button
        variant="outline"
        size="icon"
        aria-label={t('nav.nextMonth')}
        onClick={() => shiftMonth(1)}
      >
        <ChevronRight />
      </Button>
      <Button
        variant="ghost"
        disabled={month === currentMonth()}
        onClick={() => setMonth(currentMonth())}
      >
        {t('nav.today')}
      </Button>
    </div>
  );
}
