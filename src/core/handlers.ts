import type { OpName, OpOutput, OpParsed } from '@shared/api';
import type { Db } from './db/client';
import {
  createAccount,
  deleteAccount,
  listAccounts,
  setAccountArchived,
  updateAccount,
} from './services/accounts';
import { listCategories } from './services/categories';
import {
  getSettings,
  initializeSettings,
  updateSettings,
} from './services/settings';
import { monthSummary } from './services/summary';
import {
  createTransaction,
  deleteTransaction,
  listTransactions,
  toggleTransactionPaid,
  updateTransaction,
} from './services/transactions';

export type Handlers = {
  [K in OpName]: (db: Db, input: OpParsed<K>) => OpOutput<K>;
};

export const handlers: Handlers = {
  'accounts.list': listAccounts,
  'accounts.create': createAccount,
  'accounts.update': updateAccount,
  'accounts.archive': setAccountArchived,
  'accounts.delete': deleteAccount,
  'categories.list': listCategories,
  'transactions.list': listTransactions,
  'transactions.create': createTransaction,
  'transactions.update': updateTransaction,
  'transactions.togglePaid': toggleTransactionPaid,
  'transactions.delete': deleteTransaction,
  'summary.month': monthSummary,
  'settings.get': getSettings,
  'settings.initialize': initializeSettings,
  'settings.update': updateSettings,
};
