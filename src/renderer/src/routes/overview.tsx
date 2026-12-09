import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatCents } from '@shared/money';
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
import { formatDateBR } from '@renderer/lib/format';
import { cn } from '@renderer/lib/utils';
import { useUiStore } from '@renderer/stores/ui';

const GREEN = 'text-green-600 dark:text-green-400';
const RED = 'text-red-600 dark:text-red-400';

export function OverviewRoute(): React.JSX.Element {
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
      <h1 className="text-2xl font-semibold">Visão geral</h1>

      {noAccounts ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed py-16">
          <p className="text-muted-foreground">
            Nenhuma conta ainda — crie a primeira
          </p>
          <Button onClick={() => setCreating(true)}>
            <Plus /> Nova conta
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {summaryError ? (
              <p className="text-sm text-muted-foreground sm:col-span-3">
                Não foi possível carregar os dados.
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
                  title="Receitas"
                  cents={summary.incomeCents}
                  className={GREEN}
                />
                <SummaryCard
                  title="Despesas"
                  cents={summary.expenseCents}
                  className={RED}
                />
                <SummaryCard
                  title="Resultado"
                  cents={summary.resultCents}
                  className={summary.resultCents < 0 ? RED : GREEN}
                />
              </>
            )}
          </div>

          {summaryError ? null : summaryLoading || !summary ? (
            <Skeleton className="h-5 w-96 max-w-full" />
          ) : (
            <p className="text-sm text-muted-foreground">
              Saldo atual{' '}
              <span
                className={cn(
                  'tabular-nums',
                  summary.totalBalanceCents < 0 && RED,
                )}
              >
                {formatCents(summary.totalBalanceCents)}
              </span>{' '}
              · Previsto ao fim do mês{' '}
              <span
                className={cn(
                  'tabular-nums',
                  summary.projectedBalanceCents < 0 && RED,
                )}
              >
                {formatCents(summary.projectedBalanceCents)}
              </span>
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>Contas</CardTitle>
                <Link
                  to="/contas"
                  className="text-sm text-muted-foreground hover:underline"
                >
                  Gerenciar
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
                            a.currentBalanceCents < 0 && RED,
                          )}
                        >
                          {formatCents(a.currentBalanceCents)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>Últimos lançamentos</CardTitle>
                <Link
                  to="/lancamentos"
                  className="text-sm text-muted-foreground hover:underline"
                >
                  Ver todos
                </Link>
              </CardHeader>
              <CardContent>
                {txError ? (
                  <p className="text-sm text-muted-foreground">
                    Não foi possível carregar os dados.
                  </p>
                ) : txLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : recent.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nenhum lançamento neste mês
                  </p>
                ) : (
                  <ul>
                    {recent.map((t, i) => (
                      <li key={t.id}>
                        {i > 0 && <Separator className="my-2" />}
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <p className="truncate">{t.description}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatDateBR(t.date)}
                            </p>
                          </div>
                          <Amount kind={t.kind} cents={t.amountCents} />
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
            <DialogTitle>Nova conta</DialogTitle>
            <DialogDescription>
              Informe o nome, o tipo e o saldo inicial da conta.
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
  cents,
  className,
}: {
  title: string;
  cents: number;
  className: string;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className={cn('text-2xl font-semibold tabular-nums', className)}>
          {formatCents(cents)}
        </p>
      </CardContent>
    </Card>
  );
}
