import { useEffect, useState } from 'react';
import type { FolderState } from '@shared/folder';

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
