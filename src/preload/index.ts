import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { OpInput, OpName, OpOutput } from '@shared/api';
import type { Result } from '@shared/errors';
import type { FolderState } from '@shared/folder';
import type { ThemeSource } from '@shared/theme';

const DATA_CHANGED_CHANNEL = 'data:changed';
const FOLDER_CHANGED_CHANNEL = 'folder:changed';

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
  theme: {
    get: (): Promise<ThemeSource> => ipcRenderer.invoke('theme:get'),
    set: (source: ThemeSource): Promise<void> =>
      ipcRenderer.invoke('theme:set', source),
  },
  folder: {
    state: (): Promise<FolderState> => ipcRenderer.invoke('folder:state'),
    create: (): Promise<void> => ipcRenderer.invoke('folder:create'),
    open: (): Promise<void> => ipcRenderer.invoke('folder:open'),
    openRecent: (path: string): Promise<void> =>
      ipcRenderer.invoke('folder:openRecent', path),
    removeRecent: (path: string): Promise<void> =>
      ipcRenderer.invoke('folder:removeRecent', path),
    migrateLegacy: (): Promise<void> =>
      ipcRenderer.invoke('folder:migrateLegacy'),
    close: (): Promise<boolean> => ipcRenderer.invoke('folder:close'),
    publishNow: (): Promise<void> => ipcRenderer.invoke('folder:publishNow'),
    resolveConflict: (choice: 'useFolder' | 'keepMine'): Promise<void> =>
      ipcRenderer.invoke('folder:resolveConflict', choice),
    reveal: (): Promise<void> => ipcRenderer.invoke('folder:reveal'),
    onChanged(cb: (s: FolderState) => void): () => void {
      const listener = (_event: IpcRendererEvent, s: FolderState): void =>
        cb(s);
      ipcRenderer.on(FOLDER_CHANGED_CHANNEL, listener);
      return () => {
        ipcRenderer.removeListener(FOLDER_CHANGED_CHANNEL, listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
