import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { isoToLocalDate, isValidISODate, todayISO } from '@shared/dates';
import {
  transactionCreateSchema,
  type TransactionKind,
  type TransactionRow,
} from '@shared/schemas/transaction';
import { MoneyInput } from '@renderer/components/MoneyInput';
import { Button } from '@renderer/components/ui/button';
import { Calendar } from '@renderer/components/ui/calendar';
import { Checkbox } from '@renderer/components/ui/checkbox';
import { Input } from '@renderer/components/ui/input';
import { Label } from '@renderer/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@renderer/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';
import { Textarea } from '@renderer/components/ui/textarea';
import { useAccounts, useApiMutation, useCategories } from '@renderer/lib/api';
import { translateKey } from '@renderer/lib/i18n';
import { dateFnsLocale, weekStartsOn } from '@renderer/lib/format';
import { useFormatting } from '@renderer/lib/settings';
import { useUiStore } from '@renderer/stores/ui';

// Observações em branco são tratadas no envio (o schema rejeita '').
const formSchema = transactionCreateSchema.extend({
  notes: z.string().max(1000, 'validation.tooLong').optional(),
});
type FormValues = z.input<typeof formSchema>;

const NO_CATEGORY = 'none';

function isoToDate(iso: string): Date | undefined {
  if (!isValidISODate(iso)) return undefined;
  return isoToLocalDate(iso);
}

function dateToISO(date: Date): string {
  return todayISO(date);
}

interface TransactionFormProps {
  kind: TransactionKind;
  transaction?: TransactionRow;
  onDone: () => void;
}

export function TransactionForm({
  kind,
  transaction,
  onDone,
}: TransactionFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const { formatDate, language, region } = useFormatting();
  const month = useUiStore((s) => s.month);
  const accountFilter = useUiStore((s) => s.accountFilter);
  const { data: accounts = [] } = useAccounts(false);
  const { data: categories = [] } = useCategories(kind);

  const today = todayISO();
  const defaultDate = transaction
    ? transaction.date
    : today.startsWith(month)
      ? today
      : `${month}-01`;

  const activeAccounts = accounts.filter((a) => !a.archived);
  const defaultAccountId =
    transaction?.accountId ??
    (accountFilter !== null &&
    activeAccounts.some((a) => a.id === accountFilter)
      ? accountFilter
      : activeAccounts[0]?.id);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      kind,
      description: transaction?.description ?? '',
      amountMinor: transaction?.amountMinor ?? 0,
      date: defaultDate,
      paid: transaction ? transaction.paid : defaultDate <= today,
      accountId: defaultAccountId,
      categoryId: transaction?.categoryId ?? undefined,
      notes: transaction?.notes ?? '',
    },
  });

  // "Pago" acompanha a data até o usuário mexer nele.
  const paidTouched = useRef(transaction !== undefined);
  const date = watch('date');
  useEffect(() => {
    if (!paidTouched.current && isValidISODate(date)) {
      setValue('paid', date <= todayISO());
    }
  }, [date, setValue]);

  const [calendarOpen, setCalendarOpen] = useState(false);

  const create = useApiMutation('transactions.create', {
    onSuccess: () => {
      toast.success(t('transactions.created'));
      onDone();
    },
  });
  const update = useApiMutation('transactions.update', {
    onSuccess: () => {
      toast.success(t('transactions.updated'));
      onDone();
    },
  });
  const pending = create.isPending || update.isPending;

  const onSubmit = handleSubmit((values) => {
    const notes = values.notes?.trim() ? values.notes : undefined;
    if (!transaction) {
      create.mutate({ ...values, kind, notes });
      return;
    }
    const changes: Record<string, unknown> = {};
    if (values.description.trim() !== transaction.description) {
      changes.description = values.description;
    }
    if (values.amountMinor !== transaction.amountMinor) {
      changes.amountMinor = values.amountMinor;
    }
    if (values.date !== transaction.date) changes.date = values.date;
    if (values.paid !== transaction.paid) changes.paid = values.paid;
    if (values.accountId !== transaction.accountId) {
      changes.accountId = values.accountId;
    }
    if ((values.categoryId ?? null) !== transaction.categoryId) {
      changes.categoryId = values.categoryId ?? null;
    }
    if ((notes?.trim() ?? null) !== transaction.notes) {
      changes.notes = notes ?? null;
    }
    if (Object.keys(changes).length === 0) {
      onDone();
      return;
    }
    update.mutate({ id: transaction.id, ...changes });
  });

  const showArchivedCurrent =
    transaction?.accountId != null &&
    transaction.accountArchived &&
    !activeAccounts.some((a) => a.id === transaction.accountId);

  return (
    <form onSubmit={onSubmit} className="space-y-4 px-4 pb-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor="tx-description">
          {t('transactions.fieldDescription')}
        </Label>
        <Input
          id="tx-description"
          autoFocus
          aria-invalid={!!errors.description}
          {...register('description')}
        />
        {errors.description && (
          <p className="text-sm text-destructive">
            {translateKey(errors.description.message ?? '', { max: 200 })}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="tx-amount">{t('transactions.fieldAmount')}</Label>
        <Controller
          control={control}
          name="amountMinor"
          render={({ field }) => (
            <MoneyInput
              id="tx-amount"
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        {errors.amountMinor && (
          <p className="text-sm text-destructive">
            {translateKey(errors.amountMinor.message ?? '', {})}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="tx-date">{t('transactions.fieldDate')}</Label>
        <Controller
          control={control}
          name="date"
          render={({ field }) => (
            <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
              <PopoverTrigger asChild>
                <Button
                  id="tx-date"
                  type="button"
                  variant="outline"
                  className="w-full justify-start font-normal"
                >
                  <CalendarIcon />
                  {isValidISODate(field.value)
                    ? formatDate(field.value)
                    : t('transactions.chooseDate')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  locale={dateFnsLocale(language)}
                  weekStartsOn={weekStartsOn(region)}
                  selected={isoToDate(field.value)}
                  defaultMonth={isoToDate(field.value)}
                  onSelect={(d) => {
                    if (d) {
                      field.onChange(dateToISO(d));
                      setCalendarOpen(false);
                    }
                  }}
                />
              </PopoverContent>
            </Popover>
          )}
        />
        {errors.date && (
          <p className="text-sm text-destructive">
            {translateKey(errors.date.message ?? '', {})}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="tx-account">{t('transactions.fieldAccount')}</Label>
        <Controller
          control={control}
          name="accountId"
          render={({ field }) => (
            <Select
              value={field.value ? String(field.value) : ''}
              onValueChange={(v) => field.onChange(Number(v))}
            >
              <SelectTrigger id="tx-account" className="w-full">
                <SelectValue placeholder={t('transactions.chooseAccount')} />
              </SelectTrigger>
              <SelectContent>
                {showArchivedCurrent && transaction?.accountId != null && (
                  <SelectItem value={String(transaction.accountId)}>
                    {t('transactions.accountArchivedSuffix', {
                      name: transaction.accountName ?? '',
                    })}
                  </SelectItem>
                )}
                {activeAccounts.map((a) => (
                  <SelectItem key={a.id} value={String(a.id)}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.accountId && (
          <p className="text-sm text-destructive">
            {t('transactions.chooseAccount')}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="tx-category">{t('transactions.fieldCategory')}</Label>
        <Controller
          control={control}
          name="categoryId"
          render={({ field }) => (
            <Select
              value={field.value ? String(field.value) : NO_CATEGORY}
              onValueChange={(v) =>
                field.onChange(v === NO_CATEGORY ? undefined : Number(v))
              }
            >
              <SelectTrigger id="tx-category" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_CATEGORY}>
                  {t('transactions.noCategory')}
                </SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </div>

      <div className="flex items-center gap-2">
        <Controller
          control={control}
          name="paid"
          render={({ field }) => (
            <Checkbox
              id="tx-paid"
              checked={field.value}
              onCheckedChange={(v) => {
                paidTouched.current = true;
                field.onChange(v === true);
              }}
            />
          )}
        />
        <Label htmlFor="tx-paid">
          {kind === 'income'
            ? t('transactions.received')
            : t('transactions.paid')}
        </Label>
      </div>

      <div className="space-y-2">
        <Label htmlFor="tx-notes">{t('transactions.fieldNotes')}</Label>
        <Textarea id="tx-notes" rows={3} {...register('notes')} />
        {errors.notes && (
          <p className="text-sm text-destructive">
            {translateKey(errors.notes.message ?? '', { max: 1000 })}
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
