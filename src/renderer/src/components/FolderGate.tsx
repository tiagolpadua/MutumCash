import { useQueryClient } from '@tanstack/react-query';
import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react';
import { matchLanguage } from '@shared/i18n';
import { Splash } from '@renderer/components/StartupGate';
import { useFolderState } from '@renderer/lib/folder';
import { setLanguage } from '@renderer/lib/i18n';
import { StartScreen } from '@renderer/routes/start';

/** Gates the app on an open data folder: splash, StartScreen, or keyed children. */
export function FolderGate({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  const state = useFolderState();
  const queryClient = useQueryClient();
  const prevOpenPath = useRef<string | null>(null);
  const openPath = state?.kind === 'open' ? state.path : null;

  useLayoutEffect(() => {
    if (state?.kind === 'none') {
      const preferred = navigator.languages.length
        ? navigator.languages
        : [navigator.language];
      setLanguage(matchLanguage(preferred));
    }
  }, [state?.kind]);

  useLayoutEffect(() => {
    if (prevOpenPath.current !== null && prevOpenPath.current !== openPath) {
      queryClient.clear();
    }
    prevOpenPath.current = openPath;
  }, [openPath, queryClient]);

  if (state === undefined) return <Splash />;
  if (state.kind === 'none') return <StartScreen state={state} />;
  return <Fragment key={state.path}>{children}</Fragment>;
}
