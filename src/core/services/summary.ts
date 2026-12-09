import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { accounts, transactions } from '../db/schema';
import { monthBounds } from '@shared/dates';
import type { MonthSummary } from '@shared/schemas/transaction';
import { getAccountOrThrow } from './accounts';

export function monthSummary(
  db: Db,
  input: { month: string; accountId?: number },
): MonthSummary {
  const { first, last } = monthBounds(input.month);
  const scoped = input.accountId !== undefined;
  if (scoped) getAccountOrThrow(db, input.accountId!);

  // Escopo dos saldos: a conta pedida, ou todas as não arquivadas.
  const accountScope = scoped
    ? eq(accounts.id, input.accountId!)
    : eq(accounts.archived, false);
  const txScope = scoped
    ? eq(transactions.accountId, input.accountId!)
    : undefined;

  const flow = db
    .select({
      income: sql<number>`coalesce(sum(case when ${transactions.kind} = 'income' then ${transactions.amountMinor} end), 0)`,
      expense: sql<number>`coalesce(sum(case when ${transactions.kind} = 'expense' then ${transactions.amountMinor} end), 0)`,
    })
    .from(transactions)
    .where(
      and(gte(transactions.date, first), lte(transactions.date, last), txScope),
    )
    .get()!;

  const initial = db
    .select({
      total: sql<number>`coalesce(sum(${accounts.initialBalanceMinor}), 0)`,
    })
    .from(accounts)
    .where(accountScope)
    .get()!;

  const signed = sql`case when ${transactions.kind} = 'income' then ${transactions.amountMinor} else -${transactions.amountMinor} end`;
  const balances = db
    .select({
      paid: sql<number>`coalesce(sum(case when ${transactions.paid} = 1 then ${signed} end), 0)`,
      projected: sql<number>`coalesce(sum(case when ${transactions.date} <= ${last} then ${signed} end), 0)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(accountScope, txScope))
    .get()!;

  return {
    incomeMinor: flow.income,
    expenseMinor: flow.expense,
    resultMinor: flow.income - flow.expense,
    totalBalanceMinor: initial.total + balances.paid,
    projectedBalanceMinor: initial.total + balances.projected,
  };
}
