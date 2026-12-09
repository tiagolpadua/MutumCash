export const THEME_SOURCES = ['system', 'light', 'dark'] as const;

export type ThemeSource = (typeof THEME_SOURCES)[number];

/** Type guard verifying whether an unknown value is a valid {@link ThemeSource}. */
export function isThemeSource(v: unknown): v is ThemeSource {
  return (
    typeof v === 'string' && (THEME_SOURCES as readonly string[]).includes(v)
  );
}
