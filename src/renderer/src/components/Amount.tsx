import { useFormatting } from '@renderer/lib/settings';
import type { TransactionKind } from '@shared/schemas/transaction';
import { cn } from '@renderer/lib/utils';

export function Amount({
  kind,
  minor,
  className,
}: {
  kind: TransactionKind;
  minor: number;
  className?: string;
}): React.JSX.Element {
  const { formatMoney } = useFormatting();
  const income = kind === 'income';
  return (
    <span
      className={cn(
        'tabular-nums',
        income
          ? 'text-green-600 dark:text-green-400'
          : 'text-red-600 dark:text-red-400',
        className,
      )}
    >
      {income ? '+' : '−'}
      {formatMoney(minor)}
    </span>
  );
}
