import { z } from 'zod';
import {
  accountCreateSchema,
  accountUpdateSchema,
  type Account,
  type AccountWithBalance,
} from './schemas/account';
import { idSchema, monthSchema } from './schemas/common';
import {
  transactionCreateSchema,
  transactionKindSchema,
  transactionUpdateSchema,
  type Category,
  type MonthSummary,
  type Transaction,
  type TransactionRow,
} from './schemas/transaction';

export interface OperationDef<I extends z.ZodType, O> {
  description: string;
  input: I;
  destructive: boolean;
  readonly __output?: O;
}

export const defineOp =
  <O>() =>
  <I extends z.ZodType>(
    def: Omit<OperationDef<I, O>, '__output'>,
  ): OperationDef<I, O> =>
    def;

const idInput = z.object({ id: idSchema });

export const api = {
  'accounts.list': defineOp<AccountWithBalance[]>()({
    description:
      'Lista as contas com o saldo atual de cada uma (saldo inicial + receitas pagas - despesas pagas). Contas arquivadas só aparecem com includeArchived. Valores em centavos.',
    input: z.object({
      includeArchived: z
        .boolean()
        .optional()
        .describe('true para incluir contas arquivadas; padrão false'),
    }),
    destructive: false,
  }),
  'accounts.create': defineOp<Account>()({
    description:
      'Cria uma conta (corrente, poupança, carteira, investimento ou outra) com saldo inicial em centavos, que pode ser negativo. Devolve a conta criada.',
    input: accountCreateSchema,
    destructive: false,
  }),
  'accounts.update': defineOp<Account>()({
    description:
      'Altera nome, tipo, saldo inicial ou cor de uma conta existente. Envie só os campos que mudam. Devolve a conta atualizada.',
    input: accountUpdateSchema,
    destructive: false,
  }),
  'accounts.archive': defineOp<Account>()({
    description:
      'Arquiva ou desarquiva uma conta. Conta arquivada não recebe novos lançamentos e fica fora dos saldos totais, mas seus lançamentos continuam existindo.',
    input: z.object({
      id: idSchema,
      archived: z
        .boolean()
        .describe('true para arquivar; false para desarquivar'),
    }),
    destructive: false,
  }),
  'accounts.delete': defineOp<null>()({
    description:
      'Exclui uma conta definitivamente. Só é permitido se a conta não tiver lançamentos; caso contrário, use accounts.archive. Ação irreversível.',
    input: idInput,
    destructive: true,
  }),
  'categories.list': defineOp<Category[]>()({
    description:
      'Lista as categorias disponíveis para lançamentos, opcionalmente filtradas por tipo (receita ou despesa).',
    input: z.object({
      kind: transactionKindSchema
        .optional()
        .describe('filtra por income (receita) ou expense (despesa)'),
    }),
    destructive: false,
  }),
  'transactions.list': defineOp<TransactionRow[]>()({
    description:
      'Lista os lançamentos de um mês, do mais recente para o mais antigo, com nome da conta e da categoria. Pode filtrar por conta. Valores em centavos.',
    input: z.object({
      month: monthSchema.describe('mês no formato AAAA-MM'),
      accountId: idSchema.optional().describe('filtra por uma conta'),
    }),
    destructive: false,
  }),
  'transactions.create': defineOp<Transaction>()({
    description:
      'Cria um lançamento de receita ou despesa numa conta. Valores em centavos, sempre positivos. Devolve o lançamento criado.',
    input: transactionCreateSchema,
    destructive: false,
  }),
  'transactions.update': defineOp<Transaction>()({
    description:
      'Altera campos de um lançamento existente. Envie só o que muda; categoryId e notes aceitam null para limpar. Devolve o lançamento atualizado.',
    input: transactionUpdateSchema,
    destructive: false,
  }),
  'transactions.togglePaid': defineOp<Transaction>()({
    description:
      'Alterna o lançamento entre pago e pendente. Devolve o lançamento atualizado.',
    input: idInput,
    destructive: false,
  }),
  'transactions.delete': defineOp<null>()({
    description: 'Exclui um lançamento definitivamente. Ação irreversível.',
    input: idInput,
    destructive: true,
  }),
  'summary.month': defineOp<MonthSummary>()({
    description:
      'Resumo de um mês: receitas, despesas e resultado (receitas - despesas) do mês, mais saldo total atual e saldo previsto ao fim do mês. Pode filtrar por conta. Valores em centavos.',
    input: z.object({
      month: monthSchema.describe('mês no formato AAAA-MM'),
      accountId: idSchema.optional().describe('restringe o resumo a uma conta'),
    }),
    destructive: false,
  }),
} as const;

export type OpName = keyof typeof api;
export type OpInput<K extends OpName> = z.input<(typeof api)[K]['input']>;
export type OpParsed<K extends OpName> = z.output<(typeof api)[K]['input']>;
export type OpOutput<K extends OpName> = Exclude<
  (typeof api)[K]['__output'],
  undefined
>;
