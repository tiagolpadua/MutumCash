import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { FolderState } from '@shared/folder';

/** Runs a folder IPC action and surfaces any rejection via an error toast. */
export function runFolderAction(op: Promise<unknown>): void {
  void op.catch((e: unknown) => {
    toast.error(e instanceof Error ? e.message : String(e));
  });
}

/** Subscribes to the main process folder state; `undefined` until initial fetch resolves. */
export function useFolderState(): FolderState | undefined {
  const [state, setState] = useState<FolderState | undefined>(undefined);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.api.folder.onChanged((next) => {
      if (active) setState(next);
    });
    void window.api.folder.state().then((initial) => {
      if (active) setState((prev) => prev ?? initial);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return state;
}
