import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

/** '2026-12' → 'dezembro de 2026'. Monta a data por partes (sem parse de string). */
export function formatMonthLabel(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return format(new Date(year, m - 1, 1), "MMMM 'de' yyyy", { locale: ptBR });
}

/** '2026-12-08' → '08/12/2026'. */
export function formatDateBR(iso: string): string {
  const [year, m, d] = iso.split('-').map(Number);
  return format(new Date(year, m - 1, d), 'dd/MM/yyyy', { locale: ptBR });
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
