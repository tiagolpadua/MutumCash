import { MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { Account, AccountWithBalance } from '@shared/schemas/account';
import { AccountForm } from '@renderer/components/AccountForm';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { Label } from '@renderer/components/ui/label';
import { Skeleton } from '@renderer/components/ui/skeleton';
import { Switch } from '@renderer/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@renderer/components/ui/table';
import { useAccounts, useApiMutation } from '@renderer/lib/api';
import { useFormatting } from '@renderer/lib/settings';
import { cn } from '@renderer/lib/utils';

type FormState =
  | { mode: 'closed' }
  | { mode: 'create' }
  | { mode: 'edit'; account: Account };

export function AccountsRoute(): React.JSX.Element {
  const { t } = useTranslation();
  const { formatMoney } = useFormatting();
  const [showArchived, setShowArchived] = useState(false);
  const [formState, setFormState] = useState<FormState>({ mode: 'closed' });
  const [toDelete, setToDelete] = useState<AccountWithBalance | null>(null);
  const { data: accounts, isLoading } = useAccounts(showArchived);

  const archive = useApiMutation('accounts.archive', {
    onSuccess: (_data, vars) =>
      void toast.success(
        vars.archived ? t('accounts.archived') : t('accounts.unarchived'),
      ),
  });
  const remove = useApiMutation('accounts.delete', {
    onSuccess: () => void toast.success(t('accounts.deleted')),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('accounts.title')}</h1>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <Switch
              id="show-archived"
              checked={showArchived}
              onCheckedChange={setShowArchived}
            />
            <Label htmlFor="show-archived">{t('accounts.showArchived')}</Label>
          </div>
          <Button onClick={() => setFormState({ mode: 'create' })}>
            <Plus /> {t('accounts.new')}
          </Button>
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !accounts || accounts.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed py-16">
          <p className="text-muted-foreground">{t('accounts.empty')}</p>
          <Button onClick={() => setFormState({ mode: 'create' })}>
            <Plus /> {t('accounts.new')}
          </Button>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('accounts.colName')}</TableHead>
              <TableHead>{t('accounts.colType')}</TableHead>
              <TableHead className="text-right">
                {t('accounts.colBalance')}
              </TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((account) => (
              <TableRow key={account.id}>
                <TableCell className="font-medium">
                  <span className="flex items-center gap-2">
                    {account.name}
                    {account.archived && (
                      <Badge variant="secondary">
                        {t('accounts.archivedBadge')}
                      </Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell>{t(`accountTypes.${account.type}`)}</TableCell>
                <TableCell
                  className={cn(
                    'text-right tabular-nums',
                    account.currentBalanceMinor < 0 && 'text-destructive',
                  )}
                >
                  {formatMoney(account.currentBalanceMinor)}
                </TableCell>
                <TableCell>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('accounts.actionsFor', {
                          name: account.name,
                        })}
                      >
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => setFormState({ mode: 'edit', account })}
                      >
                        {t('common.edit')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          archive.mutate({
                            id: account.id,
                            archived: !account.archived,
                          })
                        }
                      >
                        {account.archived
                          ? t('common.unarchive')
                          : t('common.archive')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => setToDelete(account)}
                      >
                        {t('common.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog
        open={formState.mode !== 'closed'}
        onOpenChange={(open) => !open && setFormState({ mode: 'closed' })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {formState.mode === 'edit'
                ? t('accounts.editTitle')
                : t('accounts.new')}
            </DialogTitle>
            <DialogDescription>
              {t('accounts.formDescription')}
            </DialogDescription>
          </DialogHeader>
          {formState.mode !== 'closed' && (
            <AccountForm
              account={
                formState.mode === 'edit' ? formState.account : undefined
              }
              onDone={() => setFormState({ mode: 'closed' })}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={toDelete !== null}
        title={t('accounts.deleteTitle')}
        description={t('accounts.deleteBody', { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        onOpenChange={(open) => !open && setToDelete(null)}
        onConfirm={() => {
          if (toDelete) remove.mutate({ id: toDelete.id });
          setToDelete(null);
        }}
      />
    </div>
  );
}
