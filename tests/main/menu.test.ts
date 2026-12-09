import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, test, vi } from 'vitest';
import { createMainI18n } from '../../src/main/i18n';
import { buildMenuTemplate, type MenuActions } from '../../src/main/menu';

function makeActions(): MenuActions {
  return {
    newFolder: vi.fn<() => void>(),
    openFolder: vi.fn<() => void>(),
    openRecent: vi.fn<(path: string) => void>(),
    clearRecents: vi.fn<() => void>(),
    reveal: vi.fn<() => void>(),
    saveNow: vi.fn<() => void>(),
    closeFolder: vi.fn<() => void>(),
  };
}

function findMenu(
  template: MenuItemConstructorOptions[],
  predicate: (item: MenuItemConstructorOptions) => boolean,
): MenuItemConstructorOptions {
  const found = template.find(predicate);
  if (!found) throw new Error('Menu item not found');
  return found;
}

function submenuOf(
  item: MenuItemConstructorOptions,
): MenuItemConstructorOptions[] {
  if (!Array.isArray(item.submenu)) {
    throw new Error('Expected array submenu');
  }
  return item.submenu;
}

describe('buildMenuTemplate', () => {
  test('file menu items disabled without folder', () => {
    const { t } = createMainI18n(['en']);
    const actions = makeActions();
    const template = buildMenuTemplate({
      platform: 'darwin',
      t,
      hasFolder: false,
      recents: [],
      actions,
    });

    const fileMenu = findMenu(template, (m) => m.label === t('menu.file'));
    const items = submenuOf(fileMenu);

    const newItem = findMenu(items, (i) => i.label === t('menu.newFolder'));
    const openItem = findMenu(items, (i) => i.label === t('menu.openFolder'));
    const revealItem = findMenu(items, (i) => i.label === t('menu.revealMac'));
    const saveItem = findMenu(items, (i) => i.label === t('menu.saveNow'));
    const closeItem = findMenu(items, (i) => i.label === t('menu.closeFolder'));

    expect(newItem.enabled).not.toBe(false);
    expect(newItem.accelerator).toBe('CmdOrCtrl+Shift+N');
    expect(openItem.enabled).not.toBe(false);
    expect(openItem.accelerator).toBe('CmdOrCtrl+O');

    expect(revealItem.enabled).toBe(false);
    expect(saveItem.enabled).toBe(false);
    expect(saveItem.accelerator).toBe('CmdOrCtrl+S');
    expect(closeItem.enabled).toBe(false);

    newItem.click?.({} as never, undefined, {} as never);
    openItem.click?.({} as never, undefined, {} as never);
    expect(actions.newFolder).toHaveBeenCalledTimes(1);
    expect(actions.openFolder).toHaveBeenCalledTimes(1);
  });

  test('file menu items enabled when folder is open and trigger actions', () => {
    const { t } = createMainI18n(['en']);
    const actions = makeActions();
    const template = buildMenuTemplate({
      platform: 'linux',
      t,
      hasFolder: true,
      recents: [],
      actions,
    });

    const fileMenu = findMenu(template, (m) => m.label === t('menu.file'));
    const items = submenuOf(fileMenu);

    const revealItem = findMenu(
      items,
      (i) => i.label === t('menu.revealOther'),
    );
    const saveItem = findMenu(items, (i) => i.label === t('menu.saveNow'));
    const closeItem = findMenu(items, (i) => i.label === t('menu.closeFolder'));

    expect(revealItem.enabled).toBe(true);
    expect(saveItem.enabled).toBe(true);
    expect(closeItem.enabled).toBe(true);

    revealItem.click?.({} as never, undefined, {} as never);
    saveItem.click?.({} as never, undefined, {} as never);
    closeItem.click?.({} as never, undefined, {} as never);

    expect(actions.reveal).toHaveBeenCalledTimes(1);
    expect(actions.saveNow).toHaveBeenCalledTimes(1);
    expect(actions.closeFolder).toHaveBeenCalledTimes(1);
  });

  test('recent submenu lists entries then clear', () => {
    const { t } = createMainI18n(['en']);
    const actions = makeActions();
    const template = buildMenuTemplate({
      platform: 'darwin',
      t,
      hasFolder: false,
      recents: [
        { path: '/a/Finances', name: 'Finances', available: true },
        { path: '/b/Old', name: 'Old', available: false },
      ],
      actions,
    });

    const fileMenu = findMenu(template, (m) => m.label === t('menu.file'));
    const items = submenuOf(fileMenu);
    const recentMenu = findMenu(items, (i) => i.label === t('menu.openRecent'));
    const sub = submenuOf(recentMenu);

    expect(sub[0]?.label).toBe('Finances');
    expect(sub[0]?.enabled).toBe(true);
    expect(sub[1]?.label).toBe('Old');
    expect(sub[1]?.enabled).toBe(false);

    const last = sub.at(-1);
    expect(last?.label).toBe(t('menu.clearRecents'));
    expect(last?.enabled).toBe(true);

    sub[0]?.click?.({} as never, undefined, {} as never);
    expect(actions.openRecent).toHaveBeenCalledWith('/a/Finances');

    last?.click?.({} as never, undefined, {} as never);
    expect(actions.clearRecents).toHaveBeenCalledTimes(1);
  });

  test('recent submenu disables clear when empty', () => {
    const { t } = createMainI18n(['en']);
    const template = buildMenuTemplate({
      platform: 'win32',
      t,
      hasFolder: false,
      recents: [],
      actions: makeActions(),
    });

    const fileMenu = findMenu(template, (m) => m.label === t('menu.file'));
    const items = submenuOf(fileMenu);
    const recentMenu = findMenu(items, (i) => i.label === t('menu.openRecent'));
    const sub = submenuOf(recentMenu);

    expect(sub).toHaveLength(1);
    expect(sub[0]?.label).toBe(t('menu.clearRecents'));
    expect(sub[0]?.enabled).toBe(false);
  });

  test('darwin has app menu and Finder label; win32 has quit and Explorer label', () => {
    const { t } = createMainI18n(['en']);
    const actions = makeActions();

    const macTemplate = buildMenuTemplate({
      platform: 'darwin',
      t,
      hasFolder: true,
      recents: [],
      actions,
    });
    expect(macTemplate[0]).toEqual({ role: 'appMenu' });
    expect(macTemplate.some((m) => m.role === 'windowMenu')).toBe(true);
    expect(macTemplate.some((m) => m.role === 'editMenu')).toBe(true);
    expect(macTemplate.some((m) => m.role === 'viewMenu')).toBe(true);

    const macFile = submenuOf(
      findMenu(macTemplate, (m) => m.label === t('menu.file')),
    );
    expect(macFile.some((i) => i.label === t('menu.revealMac'))).toBe(true);
    expect(macFile.some((i) => i.role === 'quit')).toBe(false);

    const winTemplate = buildMenuTemplate({
      platform: 'win32',
      t,
      hasFolder: true,
      recents: [],
      actions,
    });
    expect(winTemplate.some((m) => m.role === 'appMenu')).toBe(false);
    expect(winTemplate.some((m) => m.role === 'windowMenu')).toBe(false);
    expect(winTemplate.some((m) => m.role === 'editMenu')).toBe(true);
    expect(winTemplate.some((m) => m.role === 'viewMenu')).toBe(true);

    const winFile = submenuOf(
      findMenu(winTemplate, (m) => m.label === t('menu.file')),
    );
    expect(winFile.some((i) => i.label === t('menu.revealOther'))).toBe(true);
    expect(winFile.at(-2)).toEqual({ type: 'separator' });
    expect(winFile.at(-1)).toEqual({ role: 'quit', label: t('menu.quit') });
  });
});

describe('createMainI18n', () => {
  test('main i18n follows OS then switches', () => {
    const i18n = createMainI18n(['pt-PT']);
    expect(i18n.language()).toBe('pt-BR');
    expect(i18n.t('menu.file')).toBe('Arquivo');

    i18n.setLanguage('es');
    expect(i18n.language()).toBe('es');
    expect(i18n.t('menu.file')).toBe('Archivo');
  });

  test('destructured t stays bound after setLanguage', () => {
    const { t, setLanguage } = createMainI18n(['en']);
    expect(t('menu.file')).toBe('File');
    setLanguage('pt-BR');
    expect(t('menu.file')).toBe('Arquivo');
  });
});
