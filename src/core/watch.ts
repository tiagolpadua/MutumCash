import type { Db } from './db/client';

/**
 * Observa `PRAGMA data_version`, que só muda quando OUTRA conexão faz commit
 * no mesmo arquivo. Devolve a função `stop`.
 */
export function watchExternalChanges(
  db: Db,
  onChange: () => void,
  intervalMs = 1000,
): () => void {
  const read = (): number =>
    db.$client.pragma('data_version', { simple: true }) as number;
  let last = read();
  const timer = setInterval(() => {
    let current: number;
    try {
      current = read();
    } catch {
      // banco fechado: encerra em silêncio
      clearInterval(timer);
      return;
    }
    if (current !== last) {
      last = current;
      onChange();
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
