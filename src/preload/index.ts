import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { OpInput, OpName, OpOutput } from '@shared/api';
import type { Result } from '@shared/errors';
import type { FolderState } from '@shared/folder';
import type {
  AutoBackupResult,
  BackupConfig,
  BackupInspectionSummary,
  BackupResult,
} from '@shared/schemas/backup';
import type { ThemeSource } from '@shared/theme';

const DATA_CHANGED_CHANNEL = 'data:changed';
const FOLDER_CHANGED_CHANNEL = 'folder:changed';
const BACKUP_CHANGED_CHANNEL = 'backup:changed';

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
  backup: {
    status: (): Promise<Result<{ lastAuto: AutoBackupResult | null }>> =>
      ipcRenderer.invoke('backup:status'),
    getConfig: (): Promise<Result<BackupConfig>> =>
      ipcRenderer.invoke('backup:getConfig'),
    setConfig: (cfg: BackupConfig): Promise<Result<BackupConfig>> =>
      ipcRenderer.invoke('backup:setConfig', cfg),
    pickFolder: (): Promise<Result<BackupConfig | null>> =>
      ipcRenderer.invoke('backup:pickFolder'),
    saveAs: (): Promise<Result<BackupResult | null>> =>
      ipcRenderer.invoke('backup:saveAs'),
    inspect: (
      arg: { path: string } | { pick: true },
    ): Promise<Result<BackupInspectionSummary | null>> =>
      ipcRenderer.invoke('backup:inspect', arg),
    restore: (token: string): Promise<Result<{ createdAt: string }>> =>
      ipcRenderer.invoke('backup:restore', token),
    onChanged(cb: () => void): () => void {
      const listener = (): void => cb();
      ipcRenderer.on(BACKUP_CHANGED_CHANNEL, listener);
      return () => {
        ipcRenderer.removeListener(BACKUP_CHANGED_CHANNEL, listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
