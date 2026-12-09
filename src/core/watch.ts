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
      if (db.$client.open === false) {
        // Closed DB: stop quietly; transient errors (e.g. SQLITE_BUSY) retry next tick.
        clearInterval(timer);
      }
      return;
    }
    if (current !== last) {
      last = current;
      try {
        onChange();
      } catch (err) {
        console.error(err);
      }
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
