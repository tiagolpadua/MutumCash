import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@renderer/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { isThemeSource, THEME_SOURCES, type ThemeSource } from '@shared/theme';

const ICONS: Record<ThemeSource, LucideIcon> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};

/** Sidebar footer button for choosing between system, light, and dark themes. */
export function ThemeToggle(): React.JSX.Element {
  const { t } = useTranslation();
  const [source, setSource] = useState<ThemeSource>('system');
  const seqRef = useRef(0);
  const committedRef = useRef<ThemeSource>('system');

  useEffect(() => {
    let active = true;
    const seq = seqRef.current;
    void window.api.theme
      .get()
      .then((current) => {
        if (active && seqRef.current === seq && isThemeSource(current)) {
          committedRef.current = current;
          setSource(current);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleValueChange = (value: string): void => {
    if (!isThemeSource(value)) return;
    const seq = ++seqRef.current;
    setSource(value);
    void window.api.theme
      .set(value)
      .then(() => {
        if (seqRef.current === seq) {
          committedRef.current = value;
        }
      })
      .catch(() => {
        if (seqRef.current === seq) {
          setSource(committedRef.current);
          toast.error(t('theme.saveError'));
        }
      });
  };

  const Icon = ICONS[source];
  const ariaLabel = t('theme.ariaLabel', { theme: t(`theme.${source}`) });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={ariaLabel}
          title={t('theme.label')}
        >
          <Icon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuRadioGroup
          value={source}
          onValueChange={handleValueChange}
        >
          {THEME_SOURCES.map((option) => {
            const OptionIcon = ICONS[option];
            return (
              <DropdownMenuRadioItem key={option} value={option}>
                <OptionIcon />
                {t(`theme.${option}`)}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
