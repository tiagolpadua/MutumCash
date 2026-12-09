import type { Db } from '../db/client';
import { accounts, settings } from '../db/schema';
import { seedCategories } from '../db/seed';
import { AppError } from '@shared/errors';
import { isLanguage } from '@shared/i18n';
import { minorDigits } from '@shared/money';
import type { OpParsed } from '@shared/api';
import type { Settings } from '@shared/schemas/settings';

// Inside db.transaction the handle has the same query API as Db.
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

function read(db: Db | Tx): Settings | null {
  const map = new Map(
    db
      .select()
      .from(settings)
      .all()
      .map((r) => [r.key, r.value]),
  );
  const language = map.get('language');
  const region = map.get('region');
  const currency = map.get('currency');
  if (!language || !isLanguage(language) || !region || !currency) return null;
  return { language, region, currency, minorDigits: minorDigits(currency) };
}

export function getSettings(db: Db): Settings | null {
  return read(db);
}

function put(tx: Tx, key: string, value: string): void {
  tx.insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run();
}

export function initializeSettings(
  db: Db,
  input: OpParsed<'settings.initialize'>,
): Settings {
  return db.transaction(
    (tx) => {
      if (tx.select().from(settings).limit(1).all().length > 0) {
        throw new AppError('CONFLICT', 'errors.settingsAlreadyInitialized');
      }
      // Plain inserts: a duplicate can never silently overwrite.
      tx.insert(settings)
        .values([
          { key: 'language', value: input.language },
          { key: 'region', value: input.region },
          { key: 'currency', value: input.currency },
        ])
        .run();
      seedCategories(tx as unknown as Db, input.language);
      return read(tx) as Settings;
    },
    { behavior: 'immediate' },
  );
}

export function updateSettings(
  db: Db,
  input: OpParsed<'settings.update'>,
): Settings {
  return db.transaction(
    (tx) => {
      const current = read(tx);
      if (!current) {
        throw new AppError('CONFLICT', 'errors.settingsNotInitialized');
      }
      if (input.currency !== undefined && input.currency !== current.currency) {
        const hasAccounts =
          tx.select().from(accounts).limit(1).all().length > 0;
        if (hasAccounts) {
          if (minorDigits(input.currency) !== current.minorDigits) {
            throw new AppError('CONFLICT', 'errors.currencyChangeBlocked');
          }
          if (!input.confirmRelabel) {
            throw new AppError(
              'CONFLICT',
              'errors.currencyRelabelNeedsConfirmation',
            );
          }
        }
      }
      if (input.language !== undefined) put(tx, 'language', input.language);
      if (input.region !== undefined) put(tx, 'region', input.region);
      if (input.currency !== undefined) put(tx, 'currency', input.currency);
      return read(tx) as Settings;
    },
    { behavior: 'immediate' },
  );
}
