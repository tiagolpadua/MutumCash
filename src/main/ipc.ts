import type { IpcMain } from 'electron';
import { api } from '@shared/api';
import { invoke } from '@core/invoke';
import type { Db } from '@core/db/client';

export const DATA_CHANGED_CHANNEL = 'data:changed';

export function registerIpc(ipcMain: Pick<IpcMain, 'handle'>, db: Db): void {
  for (const name of Object.keys(api)) {
    ipcMain.handle(`api:${name}`, (_event, input: unknown) =>
      invoke(db, name, input),
    );
  }
}
