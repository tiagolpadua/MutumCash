import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { isoToLocalDate, monthToLocalDate } from '@shared/dates';

/** '2026-12' → 'dezembro de 2026'. Monta a data por partes (sem parse de string). */
export function formatMonthLabel(month: string): string {
  return format(monthToLocalDate(month), "MMMM 'de' yyyy", { locale: ptBR });
}

/** '2026-12-08' → '08/12/2026'. */
export function formatDateBR(iso: string): string {
  return format(isoToLocalDate(iso), 'dd/MM/yyyy', { locale: ptBR });
}

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  checking: 'Conta corrente',
  savings: 'Poupança',
  wallet: 'Carteira',
  investment: 'Investimentos',
  other: 'Outra',
};

export function accountTypeLabel(type: string): string {
  return ACCOUNT_TYPE_LABELS[type] ?? type;
}
