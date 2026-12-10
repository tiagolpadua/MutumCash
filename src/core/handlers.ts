import type { OpName, OpOutput, OpParsed } from '@shared/api';
import type { HandlerContext } from './context';
import type { Db } from './db/client';
import {
  createAccount,
  deleteAccount,
  listAccounts,
  setAccountArchived,
  updateAccount,
} from './services/accounts';
import { createBackupOp, listBackupsOp } from './services/backup';
import { listCategories } from './services/categories';
import {
  getSettings,
  initializeSettings,
  updateSettings,
} from './services/settings';
import { groupSummary, monthSummary } from './services/summary';
import {
  createManyTransactions,
  createTransaction,
  deleteTransaction,
  listTransactions,
  searchTransactions,
  toggleTransactionPaid,
  updateTransaction,
} from './services/transactions';

export type Handlers = {
  [K in OpName]: (
    db: Db,
    input: OpParsed<K>,
    ctx: HandlerContext | undefined,
  ) => OpOutput<K>;
};

export const handlers: Handlers = {
  'accounts.list': listAccounts,
  'accounts.create': createAccount,
  'accounts.update': updateAccount,
  'accounts.archive': setAccountArchived,
  'accounts.delete': deleteAccount,
  'categories.list': listCategories,
  'transactions.list': listTransactions,
  'transactions.search': searchTransactions,
  'transactions.create': createTransaction,
  'transactions.createMany': createManyTransactions,
  'transactions.update': updateTransaction,
  'transactions.togglePaid': toggleTransactionPaid,
  'transactions.delete': deleteTransaction,
  'summary.month': monthSummary,
  'summary.groupBy': groupSummary,
  'settings.get': getSettings,
  'settings.initialize': initializeSettings,
  'settings.update': updateSettings,
  'backup.create': createBackupOp,
  'backup.list': listBackupsOp,
};
