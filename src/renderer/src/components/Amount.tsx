import { formatCents } from '@shared/money';
import type { TransactionKind } from '@shared/schemas/transaction';
import { cn } from '@renderer/lib/utils';

export function Amount({
  kind,
  cents,
  className,
}: {
  kind: TransactionKind;
  cents: number;
  className?: string;
}): React.JSX.Element {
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
      {formatCents(cents)}
    </span>
  );
}
