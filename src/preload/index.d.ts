import type { OpInput, OpName, OpOutput } from '@shared/api';
import type { Result } from '@shared/errors';
import type { ThemeSource } from '@shared/theme';

declare global {
  interface Window {
    api: {
      invoke<K extends OpName>(
        name: K,
        input: OpInput<K>,
      ): Promise<Result<OpOutput<K>>>;
      onDataChanged(cb: () => void): () => void;
      theme: {
        get(): Promise<ThemeSource>;
        set(source: ThemeSource): Promise<void>;
      };
    };
  }
}
