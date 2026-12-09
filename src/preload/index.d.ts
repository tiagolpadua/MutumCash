import type { OpInput, OpName, OpOutput } from '@shared/api';
import type { Result } from '@shared/errors';

declare global {
  interface Window {
    api: {
      invoke<K extends OpName>(
        name: K,
        input: OpInput<K>,
      ): Promise<Result<OpOutput<K>>>;
      onDataChanged(cb: () => void): () => void;
    };
  }
}
