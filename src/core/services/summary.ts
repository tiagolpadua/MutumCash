import { and, asc, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { accounts, categories, transactions } from '../db/schema';
import type { OpParsed } from '@shared/api';
import { monthBounds } from '@shared/dates';
import type { GroupTotal, MonthSummary } from '@shared/schemas/transaction';
import { getAccountOrThrow } from './accounts';
import { displayName } from './categories';
import { getSettings } from './settings';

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

export function groupSummary(
  db: Db,
  input: OpParsed<'summary.groupBy'>,
): GroupTotal[] {
  const conditions: SQL[] = [
    gte(transactions.date, input.from),
    lte(transactions.date, input.to),
  ];
  if (input.kind !== undefined) {
    conditions.push(eq(transactions.kind, input.kind));
  }
  if (input.accountId !== undefined) {
    conditions.push(eq(transactions.accountId, input.accountId));
  }
  if (input.paid !== undefined) {
    conditions.push(eq(transactions.paid, input.paid));
  }
  const where = and(...conditions);

  const incomeExpr = sql<number>`coalesce(sum(case when ${transactions.kind} = 'income' then ${transactions.amountMinor} end), 0)`;
  const expenseExpr = sql<number>`coalesce(sum(case when ${transactions.kind} = 'expense' then ${transactions.amountMinor} end), 0)`;
  const countExpr = sql<number>`count(*)`;

  if (input.by === 'month') {
    const monthExpr = sql<string>`substr(${transactions.date}, 1, 7)`;
    return db
      .select({
        key: monthExpr,
        incomeMinor: incomeExpr,
        expenseMinor: expenseExpr,
        count: countExpr,
      })
      .from(transactions)
      .where(where)
      .groupBy(monthExpr)
      .orderBy(asc(monthExpr))
      .all()
      .map((r) => ({
        key: r.key,
        label: r.key,
        incomeMinor: r.incomeMinor,
        expenseMinor: r.expenseMinor,
        resultMinor: r.incomeMinor - r.expenseMinor,
        count: r.count,
      }));
  }

  if (input.by === 'category') {
    const language = getSettings(db)?.language;
    return db
      .select({
        key: transactions.categoryId,
        name: categories.name,
        seedKey: categories.seedKey,
        incomeMinor: incomeExpr,
        expenseMinor: expenseExpr,
        count: countExpr,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(where)
      .groupBy(transactions.categoryId)
      .orderBy(desc(expenseExpr), asc(transactions.categoryId))
      .all()
      .map((r) => ({
        key: r.key,
        label:
          r.name !== null ? displayName(language, r.name, r.seedKey) : null,
        incomeMinor: r.incomeMinor,
        expenseMinor: r.expenseMinor,
        resultMinor: r.incomeMinor - r.expenseMinor,
        count: r.count,
      }));
  }

  return db
    .select({
      key: transactions.accountId,
      label: accounts.name,
      incomeMinor: incomeExpr,
      expenseMinor: expenseExpr,
      count: countExpr,
    })
    .from(transactions)
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(where)
    .groupBy(transactions.accountId)
    .orderBy(desc(expenseExpr), asc(transactions.accountId))
    .all()
    .map((r) => ({
      key: r.key,
      label: r.label,
      incomeMinor: r.incomeMinor,
      expenseMinor: r.expenseMinor,
      resultMinor: r.incomeMinor - r.expenseMinor,
      count: r.count,
    }));
}
