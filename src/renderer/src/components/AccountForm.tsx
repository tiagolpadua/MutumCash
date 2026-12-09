import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  accountCreateSchema,
  accountTypeSchema,
  type Account,
} from '@shared/schemas/account';
import { MoneyInput } from '@renderer/components/MoneyInput';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { Label } from '@renderer/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';
import { translateKey } from '@renderer/lib/i18n';
import { useApiMutation } from '@renderer/lib/api';

type FormValues = z.input<typeof accountCreateSchema>;

interface AccountFormProps {
  account?: Account;
  onDone: () => void;
}

export function AccountForm({
  account,
  onDone,
}: AccountFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(accountCreateSchema),
    defaultValues: {
      name: account?.name ?? '',
      type: account?.type ?? 'checking',
      initialBalanceMinor: account?.initialBalanceMinor ?? 0,
    },
  });

  const create = useApiMutation('accounts.create', {
    onSuccess: () => {
      toast.success(t('accounts.created'));
      onDone();
    },
  });
  const update = useApiMutation('accounts.update', {
    onSuccess: () => {
      toast.success(t('accounts.updated'));
      onDone();
    },
  });
  const pending = create.isPending || update.isPending;

  const onSubmit = handleSubmit((values) => {
    if (!account) {
      create.mutate(values);
      return;
    }
    const changes: Partial<FormValues> = {};
    if (values.name.trim() !== account.name) changes.name = values.name;
    if (values.type !== account.type) changes.type = values.type;
    if (values.initialBalanceMinor !== account.initialBalanceMinor) {
      changes.initialBalanceMinor = values.initialBalanceMinor;
    }
    if (Object.keys(changes).length === 0) {
      onDone();
      return;
    }
    update.mutate({ id: account.id, ...changes });
  });

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor="account-name">{t('accounts.fieldName')}</Label>
        <Input
          id="account-name"
          autoFocus
          aria-invalid={!!errors.name}
          {...register('name')}
        />
        {errors.name && (
          <p className="text-sm text-destructive">
            {translateKey(errors.name.message ?? '', { max: 80 })}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="account-type">{t('accounts.fieldType')}</Label>
        <Controller
          control={control}
          name="type"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="account-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {accountTypeSchema.options.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`accountTypes.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.type && (
          <p className="text-sm text-destructive">
            {translateKey(errors.type.message ?? '', {})}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="account-balance">
          {t('accounts.fieldInitialBalance')}
        </Label>
        <Controller
          control={control}
          name="initialBalanceMinor"
          render={({ field }) => (
            <MoneyInput
              id="account-balance"
              allowNegative
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        {errors.initialBalanceMinor && (
          <p className="text-sm text-destructive">
            {translateKey(errors.initialBalanceMinor.message ?? '', {})}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
