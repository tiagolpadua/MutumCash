import { useEffect, useState } from 'react';

export type ThemeName = 'light' | 'dark';

const QUERY = '(prefers-color-scheme: dark)';

function current(): ThemeName {
  return window.matchMedia(QUERY).matches ? 'dark' : 'light';
}

/** Segue o tema do sistema: aplica/remove a classe `dark` em <html>. */
export function useTheme(): ThemeName {
  const [theme, setTheme] = useState<ThemeName>(current);

  useEffect(() => {
    const mql = window.matchMedia(QUERY);
    const apply = (): void => {
      const next = mql.matches ? 'dark' : 'light';
      document.documentElement.classList.toggle('dark', next === 'dark');
      setTheme(next);
    };
    apply();
    mql.addEventListener('change', apply);
    return () => mql.removeEventListener('change', apply);
  }, []);

  return theme;
}
