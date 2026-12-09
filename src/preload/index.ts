import { contextBridge, ipcRenderer } from 'electron';
import type { OpInput, OpName, OpOutput } from '@shared/api';
import type { Result } from '@shared/errors';

const DATA_CHANGED_CHANNEL = 'data:changed';

const api = {
  invoke<K extends OpName>(
    name: K,
    input: OpInput<K>,
  ): Promise<Result<OpOutput<K>>> {
    return ipcRenderer.invoke(`api:${name}`, input);
  },
  onDataChanged(cb: () => void): () => void {
    const listener = (): void => cb();
    ipcRenderer.on(DATA_CHANGED_CHANNEL, listener);
    return () => {
      ipcRenderer.removeListener(DATA_CHANGED_CHANNEL, listener);
    };
  },
};

contextBridge.exposeInMainWorld('api', api);
