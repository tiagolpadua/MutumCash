export const MAX_CENTS = 99_999_999_999;

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/** Formata centavos como `R$ 1.234,56` (espaços não separáveis viram espaço comum). */
export function formatCents(cents: number): string {
  return brl.format(cents / 100).replace(/[  ]/g, ' ');
}

/** Só dígitos contam; satura em MAX_CENTS. */
export function digitsToCents(digits: string, negative = false): number {
  const onlyDigits = digits.replace(/\D/g, '').replace(/^0+/, '');
  // Mais de 12 dígitos já excede MAX_CENTS; evita perda de precisão.
  const value =
    onlyDigits.length > 12
      ? MAX_CENTS
      : Math.min(Number(onlyDigits || '0'), MAX_CENTS);
  return negative && value !== 0 ? -value : value;
}

/** Valor absoluto em dígitos, para inicializar o MoneyInput. */
export function centsToDigits(cents: number): string {
  return String(Math.abs(Math.trunc(cents)));
}
