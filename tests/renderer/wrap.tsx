import type { ReactNode } from 'react';
import { SettingsProvider } from '@renderer/lib/settings';
import type { Settings } from '@shared/schemas/settings';

export const BRL: Settings = {
  language: 'pt-BR',
  region: 'BR',
  currency: 'BRL',
  minorDigits: 2,
};

export function withSettings(settings: Settings = BRL) {
  return ({ children }: { children: ReactNode }): React.JSX.Element => (
    <SettingsProvider settings={settings}>{children}</SettingsProvider>
  );
}
