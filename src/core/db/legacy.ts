import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from './client';
import { accounts, categories, settings, transactions } from './schema';

const LEGACY_CATEGORIES = {
  expense: {
    Alimentação: 'food',
    Moradia: 'housing',
    Transporte: 'transport',
    Saúde: 'health',
    Educação: 'education',
    Lazer: 'leisure',
    Compras: 'shopping',
    'Contas e serviços': 'bills',
    Outros: 'other_expense',
  },
  income: {
    Salário: 'salary',
    Investimentos: 'investments',
    Outros: 'other_income',
  },
} as const;

/** Foundation-stage databases (data, no settings) become pt-BR / BR / BRL. */
export function applyLegacyDefaults(db: Db): void {
  db.transaction(
    (tx) => {
      if (tx.select().from(settings).limit(1).all().length > 0) return;
      const hasData =
        tx.select().from(accounts).limit(1).all().length > 0 ||
        tx.select().from(categories).limit(1).all().length > 0 ||
        tx.select().from(transactions).limit(1).all().length > 0;
      if (!hasData) return;
      tx.insert(settings)
        .values([
          { key: 'language', value: 'pt-BR' },
          { key: 'region', value: 'BR' },
          { key: 'currency', value: 'BRL' },
        ])
        .run();
      const taken = new Set(
        tx
          .select({ k: categories.seedKey })
          .from(categories)
          .all()
          .map((r) => r.k),
      );
      for (const kind of ['expense', 'income'] as const) {
        for (const [name, seedKey] of Object.entries(LEGACY_CATEGORIES[kind])) {
          // Lowest id wins; never reuse a seed_key already held (unique index).
          if (taken.has(seedKey)) continue;
          const row = tx
            .select({ id: categories.id })
            .from(categories)
            .where(
              and(
                eq(categories.name, name),
                eq(categories.kind, kind),
                isNull(categories.seedKey),
              ),
            )
            .orderBy(categories.id)
            .get();
          if (row) {
            taken.add(seedKey);
            tx.update(categories)
              .set({ seedKey })
              .where(eq(categories.id, row.id))
              .run();
          }
        }
      }
    },
    { behavior: 'immediate' },
  );
}
