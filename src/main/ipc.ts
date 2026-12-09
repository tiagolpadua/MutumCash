import type { IpcMain } from 'electron';
import { api } from '@shared/api';
import { AppError, type Result } from '@shared/errors';
import type { HandlerContext } from '@core/context';
import { invoke } from '@core/invoke';
import type { FolderSession } from '@core/folder/session';

export const DATA_CHANGED_CHANNEL = 'data:changed';

function noFolderResult(): Result<never> {
  const err = new AppError('NO_FOLDER', 'errors.noFolder');
  return {
    ok: false,
    error: {
      code: err.code,
      key: err.key,
      params: err.params,
      message: err.message,
    },
  };
}

/** Registers `api:*` IPC handlers routing operations to the active folder session. */
export function registerIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  getSession: () => FolderSession | null,
  getContext?: (session: FolderSession) => HandlerContext,
): void {
  for (const name of Object.keys(api)) {
    ipcMain.handle(`api:${name}`, (_event, input: unknown) => {
      const session = getSession();
      if (!session) {
        return noFolderResult();
      }
      const res = invoke(session.db, name, input, getContext?.(session));
      if (res.ok) {
        session.markChanged();
      }
      return res;
    });
  }
}
