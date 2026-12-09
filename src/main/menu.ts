import type { MenuItemConstructorOptions } from 'electron';
import type { TFunction } from 'i18next';

export interface MenuActions {
  newFolder: () => void;
  openFolder: () => void;
  openRecent: (path: string) => void;
  clearRecents: () => void;
  reveal: () => void;
  saveNow: () => void;
  closeFolder: () => void;
}

export interface RecentMenuEntry {
  path: string;
  name: string;
  available: boolean;
}

export interface BuildMenuInput {
  platform: NodeJS.Platform;
  t: TFunction;
  hasFolder: boolean;
  recents: RecentMenuEntry[];
  actions: MenuActions;
}

/** Builds the Electron application menu template for the current platform and folder state. */
export function buildMenuTemplate({
  platform,
  t,
  hasFolder,
  recents,
  actions,
}: BuildMenuInput): MenuItemConstructorOptions[] {
  const isMac = platform === 'darwin';

  const recentSubmenu: MenuItemConstructorOptions[] = [
    ...recents.map((entry) => ({
      label: entry.name,
      enabled: entry.available,
      click: () => actions.openRecent(entry.path),
    })),
    ...(recents.length > 0 ? [{ type: 'separator' as const }] : []),
    {
      label: t('menu.clearRecents'),
      enabled: recents.length > 0,
      click: () => actions.clearRecents(),
    },
  ];

  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: t('menu.newFolder'),
      accelerator: 'CmdOrCtrl+Shift+N',
      enabled: true,
      click: () => actions.newFolder(),
    },
    {
      label: t('menu.openFolder'),
      accelerator: 'CmdOrCtrl+O',
      enabled: true,
      click: () => actions.openFolder(),
    },
    {
      label: t('menu.openRecent'),
      submenu: recentSubmenu,
    },
    { type: 'separator' },
    {
      label: isMac ? t('menu.revealMac') : t('menu.revealOther'),
      enabled: hasFolder,
      click: () => actions.reveal(),
    },
    {
      label: t('menu.saveNow'),
      accelerator: 'CmdOrCtrl+S',
      enabled: hasFolder,
      click: () => actions.saveNow(),
    },
    {
      label: t('menu.closeFolder'),
      enabled: hasFolder,
      click: () => actions.closeFolder(),
    },
    ...(isMac
      ? []
      : [
          { type: 'separator' as const },
          { role: 'quit' as const, label: t('menu.quit') },
        ]),
  ];

  return [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { label: t('menu.file'), submenu: fileSubmenu },
    { role: 'editMenu', label: t('menu.edit') },
    { role: 'viewMenu', label: t('menu.view') },
    ...(isMac
      ? [{ role: 'windowMenu' as const, label: t('menu.window') }]
      : []),
  ];
}
