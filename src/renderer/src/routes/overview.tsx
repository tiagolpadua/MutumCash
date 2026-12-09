import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AccountForm } from '@renderer/components/AccountForm';
import { Amount } from '@renderer/components/Amount';
import { Button } from '@renderer/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@renderer/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Separator } from '@renderer/components/ui/separator';
import { Skeleton } from '@renderer/components/ui/skeleton';
import {
  useAccounts,
  useMonthSummary,
  useTransactions,
} from '@renderer/lib/api';
import { useFormatting } from '@renderer/lib/settings';
import { cn } from '@renderer/lib/utils';
import { useUiStore } from '@renderer/stores/ui';

const GREEN = 'text-green-600 dark:text-green-400';
const RED = 'text-red-600 dark:text-red-400';

export function OverviewRoute(): React.JSX.Element {
  const { t } = useTranslation();
  const { formatMoney, formatDate } = useFormatting();
  const month = useUiStore((s) => s.month);
  const [creating, setCreating] = useState(false);
  const {
    data: summary,
    isLoading: summaryLoading,
    isError: summaryError,
  } = useMonthSummary(month);
  const { data: accounts, isLoading: accountsLoading } = useAccounts(false);
  const { data: allAccounts, isLoading: allLoading } = useAccounts(true);
  const {
    data: transactions,
    isLoading: txLoading,
    isError: txError,
  } = useTransactions(month);

  const noAccounts = !allLoading && (allAccounts?.length ?? 0) === 0;
  const recent = (transactions ?? []).slice(0, 5);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t('overview.title')}</h1>

      {noAccounts ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed py-16">
          <p className="text-muted-foreground">{t('overview.noAccounts')}</p>
          <Button onClick={() => setCreating(true)}>
            <Plus /> {t('accounts.new')}
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {summaryError ? (
              <p className="text-sm text-muted-foreground sm:col-span-3">
                {t('overview.loadError')}
              </p>
            ) : summaryLoading || !summary ? (
              <>
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
              </>
            ) : (
              <>
                <SummaryCard
                  title={t('overview.income')}
                  minor={summary.incomeMinor}
                  className={GREEN}
                />
                <SummaryCard
                  title={t('overview.expense')}
                  minor={summary.expenseMinor}
                  className={RED}
                />
                <SummaryCard
                  title={t('overview.result')}
                  minor={summary.resultMinor}
                  className={summary.resultMinor < 0 ? RED : GREEN}
                />
              </>
            )}
          </div>

          {summaryError ? null : summaryLoading || !summary ? (
            <Skeleton className="h-5 w-96 max-w-full" />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('overview.currentBalance')}{' '}
              <span
                className={cn(
                  'tabular-nums',
                  summary.totalBalanceMinor < 0 && RED,
                )}
              >
                {formatMoney(summary.totalBalanceMinor)}
              </span>{' '}
              · {t('overview.projectedBalance')}{' '}
              <span
                className={cn(
                  'tabular-nums',
                  summary.projectedBalanceMinor < 0 && RED,
                )}
              >
                {formatMoney(summary.projectedBalanceMinor)}
              </span>
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>{t('overview.accounts')}</CardTitle>
                <Link
                  to="/accounts"
                  className="text-sm text-muted-foreground hover:underline"
                >
                  {t('overview.manage')}
                </Link>
              </CardHeader>
              <CardContent>
                {accountsLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : (
                  <ul className="space-y-2">
                    {(accounts ?? []).map((a) => (
                      <li
                        key={a.id}
                        className="flex items-center justify-between gap-4"
                      >
                        <span>{a.name}</span>
                        <span
                          className={cn(
                            'tabular-nums',
                            a.currentBalanceMinor < 0 && RED,
                          )}
                        >
                          {formatMoney(a.currentBalanceMinor)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>{t('overview.recent')}</CardTitle>
                <Link
                  to="/transactions"
                  className="text-sm text-muted-foreground hover:underline"
                >
                  {t('overview.viewAll')}
                </Link>
              </CardHeader>
              <CardContent>
                {txError ? (
                  <p className="text-sm text-muted-foreground">
                    {t('overview.loadError')}
                  </p>
                ) : txLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : recent.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('overview.noTransactions')}
                  </p>
                ) : (
                  <ul>
                    {recent.map((tx, i) => (
                      <li key={tx.id}>
                        {i > 0 && <Separator className="my-2" />}
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <p className="truncate">{tx.description}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatDate(tx.date)}
                            </p>
                          </div>
                          <Amount kind={tx.kind} minor={tx.amountMinor} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('accounts.new')}</DialogTitle>
            <DialogDescription>
              {t('accounts.formDescription')}
            </DialogDescription>
          </DialogHeader>
          {creating && <AccountForm onDone={() => setCreating(false)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SummaryCard({
  title,
  minor,
  className,
}: {
  title: string;
  minor: number;
  className: string;
}): React.JSX.Element {
  const { formatMoney } = useFormatting();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className={cn('text-2xl font-semibold tabular-nums', className)}>
          {formatMoney(minor)}
        </p>
      </CardContent>
    </Card>
  );
}
