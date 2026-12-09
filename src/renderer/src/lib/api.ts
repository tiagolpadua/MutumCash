import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { toast } from 'sonner';
import type { OpInput, OpName, OpOutput } from '@shared/api';
import { AppError } from '@shared/errors';

export async function call<K extends OpName>(
  name: K,
  input: OpInput<K>,
): Promise<OpOutput<K>> {
  const result = await window.api.invoke(name, input);
  if (!result.ok) {
    throw new AppError(
      result.error.code,
      result.error.key,
      result.error.params,
    );
  }
  return result.data;
}

export function useAccounts(includeArchived = false) {
  return useQuery({
    queryKey: ['accounts', { includeArchived }],
    queryFn: () => call('accounts.list', { includeArchived }),
  });
}

export function useCategories(kind?: 'income' | 'expense') {
  return useQuery({
    queryKey: ['categories', { kind: kind ?? null }],
    queryFn: () => call('categories.list', kind ? { kind } : {}),
  });
}

export function useTransactions(month: string, accountId?: number | null) {
  return useQuery({
    queryKey: ['transactions', { month, accountId: accountId ?? null }],
    queryFn: () =>
      call('transactions.list', {
        month,
        ...(accountId != null ? { accountId } : {}),
      }),
  });
}

export function useMonthSummary(month: string, accountId?: number | null) {
  return useQuery({
    queryKey: ['summary', { month, accountId: accountId ?? null }],
    queryFn: () =>
      call('summary.month', {
        month,
        ...(accountId != null ? { accountId } : {}),
      }),
  });
}

type ExtraOptions<K extends OpName> = Pick<
  UseMutationOptions<OpOutput<K>, Error, OpInput<K>>,
  'onSuccess' | 'onError'
>;

/** Mutação que invalida accounts/transactions/summary e mostra toast de erro. */
export function useApiMutation<K extends OpName>(
  name: K,
  options: ExtraOptions<K> = {},
) {
  const queryClient = useQueryClient();
  return useMutation<OpOutput<K>, Error, OpInput<K>>({
    mutationFn: (input) => call(name, input),
    ...options,
    onSuccess: async (...args) => {
      await Promise.all(
        ['accounts', 'transactions', 'summary'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
      await options.onSuccess?.(...args);
    },
    onError: (err, ...rest) => {
      toast.error(err.message);
      return options.onError?.(err, ...rest);
    },
  });
}

/** Invalida tudo quando o banco muda por fora (ex.: escrita externa). */
export function useDataChangedInvalidation(): void {
  const queryClient = useQueryClient();
  useEffect(
    () => window.api.onDataChanged(() => void queryClient.invalidateQueries()),
    [queryClient],
  );
}
