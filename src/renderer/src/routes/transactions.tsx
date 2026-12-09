import { tableFeatures, useTable, type ColumnDef } from '@tanstack/react-table';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type {
  TransactionKind,
  TransactionRow,
} from '@shared/schemas/transaction';
import { Amount } from '@renderer/components/Amount';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { TransactionForm } from '@renderer/components/TransactionForm';
import { Button } from '@renderer/components/ui/button';
import { Checkbox } from '@renderer/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@renderer/components/ui/sheet';
import { Skeleton } from '@renderer/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@renderer/components/ui/table';
import {
  useAccounts,
  useApiMutation,
  useMonthSummary,
  useTransactions,
} from '@renderer/lib/api';
import { useFormatting } from '@renderer/lib/settings';
import { cn } from '@renderer/lib/utils';
import { useUiStore } from '@renderer/stores/ui';

type SheetState =
  | { mode: 'closed' }
  | { mode: 'create'; kind: TransactionKind }
  | { mode: 'edit'; transaction: TransactionRow };

const ALL = 'all';
const features = tableFeatures({});
const NO_ROWS: TransactionRow[] = [];

export function TransactionsRoute(): React.JSX.Element {
  const { formatMoney, formatDate } = useFormatting();
  const month = useUiStore((s) => s.month);
  const accountFilter = useUiStore((s) => s.accountFilter);
  const setAccountFilter = useUiStore((s) => s.setAccountFilter);
  const [sheet, setSheet] = useState<SheetState>({ mode: 'closed' });
  const [toDelete, setToDelete] = useState<TransactionRow | null>(null);

  const { data: accounts = [], isSuccess: accountsLoaded } = useAccounts(false);
  const {
    data: transactions,
    isLoading,
    isError,
  } = useTransactions(month, accountFilter);
  const { data: summary } = useMonthSummary(month, accountFilter);

  const togglePaid = useApiMutation('transactions.togglePaid');
  const remove = useApiMutation('transactions.delete', {
    onSuccess: () => void toast.success('Lançamento excluído'),
  });

  const activeAccounts = accounts.filter((a) => !a.archived);
  const noAccount = activeAccounts.length === 0;

  useEffect(() => {
    if (
      accountsLoaded &&
      accountFilter !== null &&
      !activeAccounts.some((a) => a.id === accountFilter)
    ) {
      setAccountFilter(null);
    }
  }, [accountsLoaded, accountFilter, activeAccounts, setAccountFilter]);
  const hint = noAccount ? 'Crie uma conta primeiro' : undefined;

  const toggle = togglePaid.mutate;
  const columns = useMemo<ColumnDef<typeof features, TransactionRow>[]>(
    () => [
      {
        accessorKey: 'date',
        header: 'Data',
        cell: ({ row }) => formatDate(row.original.date),
      },
      { accessorKey: 'description', header: 'Descrição' },
      {
        id: 'category',
        header: 'Categoria',
        cell: ({ row }) => row.original.categoryName ?? '—',
      },
      {
        id: 'account',
        header: 'Conta',
        cell: ({ row }) => row.original.accountName ?? '—',
      },
      {
        id: 'amount',
        header: () => <div className="text-right">Valor</div>,
        cell: ({ row }) => {
          const t = row.original;
          return (
            <div className="text-right">
              <Amount kind={t.kind} minor={t.amountMinor} />
            </div>
          );
        },
      },
      {
        id: 'paid',
        header: 'Pago',
        cell: ({ row }) => (
          // Só impede que o clique (inclusive vindo do portal do menu) abra a
          // edição da linha; a interação real fica no controle interno.
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div onClick={(e) => e.stopPropagation()}>
            <Checkbox
              aria-label={`Pago: ${row.original.description}`}
              checked={row.original.paid}
              onCheckedChange={() => toggle({ id: row.original.id })}
            />
          </div>
        ),
      },
      {
        id: 'actions',
        header: () => null,
        cell: ({ row }) => (
          // Só impede que o clique (inclusive vindo do portal do menu) abra a
          // edição da linha; a interação real fica no controle interno.
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Ações de ${row.original.description}`}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setToDelete(row.original)}
                >
                  Excluir
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [toggle, formatDate],
  );

  const table = useTable({
    features,
    columns,
    data: transactions ?? NO_ROWS,
    getRowId: (row) => String(row.id),
  });

  const closeSheet = (): void => setSheet({ mode: 'closed' });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Lançamentos</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={accountFilter === null ? ALL : String(accountFilter)}
            onValueChange={(v) =>
              setAccountFilter(v === ALL ? null : Number(v))
            }
          >
            <SelectTrigger className="w-48" aria-label="Filtrar por conta">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas</SelectItem>
              {activeAccounts.map((a) => (
                <SelectItem key={a.id} value={String(a.id)}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span title={hint}>
            <Button
              disabled={noAccount}
              onClick={() => setSheet({ mode: 'create', kind: 'income' })}
            >
              <Plus /> Nova receita
            </Button>
          </span>
          <span title={hint}>
            <Button
              variant="outline"
              disabled={noAccount}
              onClick={() => setSheet({ mode: 'create', kind: 'expense' })}
            >
              <Plus /> Nova despesa
            </Button>
          </span>
        </div>
      </div>

      {isError ? (
        <div className="rounded-lg border border-dashed py-16 text-center text-muted-foreground">
          Não foi possível carregar os dados.
        </div>
      ) : isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !transactions || transactions.length === 0 ? (
        <div className="rounded-lg border border-dashed py-16 text-center text-muted-foreground">
          Nenhum lançamento neste mês
        </div>
      ) : (
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => (
                  <TableHead key={header.id}>
                    <table.FlexRender header={header} />
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                className="cursor-pointer"
                onClick={() =>
                  setSheet({ mode: 'edit', transaction: row.original })
                }
              >
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-wrap justify-end gap-6 border-t pt-4 text-sm">
        <div>
          <span className="text-muted-foreground">Receitas </span>
          <span className="tabular-nums text-green-600 dark:text-green-400">
            {formatMoney(summary?.incomeMinor ?? 0)}
          </span>
        </div>
        <div>
          <span className="text-muted-foreground">Despesas </span>
          <span className="tabular-nums text-red-600 dark:text-red-400">
            {formatMoney(summary?.expenseMinor ?? 0)}
          </span>
        </div>
        <div>
          <span className="text-muted-foreground">Resultado </span>
          <span
            className={cn(
              'font-medium tabular-nums',
              (summary?.resultMinor ?? 0) < 0 && 'text-destructive',
            )}
          >
            {formatMoney(summary?.resultMinor ?? 0)}
          </span>
        </div>
      </div>

      <Sheet
        open={sheet.mode !== 'closed'}
        onOpenChange={(open) => !open && closeSheet()}
      >
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {sheet.mode === 'edit'
                ? 'Editar lançamento'
                : sheet.mode === 'create' && sheet.kind === 'income'
                  ? 'Nova receita'
                  : 'Nova despesa'}
            </SheetTitle>
            <SheetDescription>Informe os dados do lançamento.</SheetDescription>
          </SheetHeader>
          {sheet.mode === 'create' && (
            <TransactionForm kind={sheet.kind} onDone={closeSheet} />
          )}
          {sheet.mode === 'edit' && (
            <TransactionForm
              key={sheet.transaction.id}
              kind={sheet.transaction.kind}
              transaction={sheet.transaction}
              onDone={closeSheet}
            />
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={toDelete !== null}
        title="Excluir lançamento"
        description={`Excluir "${toDelete?.description ?? ''}" definitivamente? Esta ação não pode ser desfeita.`}
        confirmLabel="Excluir"
        onOpenChange={(open) => !open && setToDelete(null)}
        onConfirm={() => {
          if (toDelete) remove.mutate({ id: toDelete.id });
          setToDelete(null);
        }}
      />
    </div>
  );
}
