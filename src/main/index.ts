import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  shell,
} from 'electron';
import os from 'node:os';
import { basename, join } from 'node:path';
import { electronApp, is, optimizer } from '@electron-toolkit/utils';
import { liveAgentLocks } from '@core/agent-lock';
import type { BackupFolderRef } from '@core/backup/create';
import { DB_FILE } from '@core/folder/constants';
import { loadMachine } from '@core/folder/machine';
import type { Answers, Ask, Question } from '@core/folder/open';
import { readRecents } from '@core/folder/recent';
import { latestMigration } from '@core/folder/snapshot';
import { cacheDirFor } from '@core/folder/state';
import { invokeTyped } from '@core/invoke';
import type { FolderState } from '@shared/folder';
import { matchLanguage } from '@shared/i18n';
import icon from '../../resources/icon.png?asset';
import {
  BACKUP_CHANGED_CHANNEL,
  createBackupController,
  handlerContextFromConfig,
  registerBackupIpc,
  type BackupController,
} from './backup';
import {
  FOLDER_CHANGED_CHANNEL,
  FolderController,
  registerFolderIpc,
} from './folder-controller';
import { runHeadless } from './headless';
import { createMainI18n, type MainI18n } from './i18n';
import { DATA_CHANGED_CHANNEL, registerIpc } from './ipc';
import { buildMenuTemplate, type MenuActions } from './menu';
import { parseMode } from './mode';
import {
  backupConfigPath,
  defaultBackupDir,
  inspectWorkRoot,
  migrationsPath,
  themePath,
  userDataPath,
} from './paths';
import {
  loadTheme,
  registerThemeIpc,
  saveTheme,
  windowBackground,
} from './theme';

const mode = parseMode(process.argv);

let mainWindow: BrowserWindow | null = null;
let controller: FolderController | null = null;
let backupController: BackupController | null = null;
let quitInFlight = false;
let quitDone = false;

function showMessageBox(
  options: Electron.MessageBoxOptions,
): Promise<Electron.MessageBoxReturnValue> {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showMessageBox(mainWindow, options);
  }
  return dialog.showMessageBox(options);
}

async function promptQuestion(
  i18n: MainI18n,
  q: Question,
): Promise<Answers[Question['kind']]> {
  if (q.kind === 'foreignLock') {
    const time = new Date(q.openedAt).toLocaleString(i18n.language());
    const { response } = await showMessageBox({
      type: 'warning',
      message: i18n.t('folder.dialogs.foreignLock', {
        machine: q.machineName,
        time,
      }),
      buttons: [i18n.t('folder.dialogs.openAnyway'), i18n.t('common.cancel')],
      defaultId: 1,
      cancelId: 1,
    });
    return response === 0 ? 'open' : 'cancel';
  }

  if (q.kind === 'stillSyncing') {
    const { response } = await showMessageBox({
      type: 'warning',
      message: i18n.t('folder.dialogs.stillSyncing'),
      buttons: [i18n.t('folder.dialogs.retry'), i18n.t('common.cancel')],
      defaultId: 0,
      cancelId: 1,
    });
    return response === 0 ? 'retry' : 'cancel';
  }

  const time = new Date(q.folderAt).toLocaleString(i18n.language());
  const { response } = await showMessageBox({
    type: 'warning',
    message: i18n.t('folder.dialogs.conflict', {
      machine: q.folderBy,
      time,
    }),
    detail: i18n.t('folder.dialogs.loserNote'),
    buttons: [
      i18n.t('folder.dialogs.useFolder'),
      i18n.t('folder.dialogs.keepMine'),
      i18n.t('common.cancel'),
    ],
    defaultId: 2,
    cancelId: 2,
  });
  if (response === 0) return 'useFolder';
  if (response === 1) return 'keepMine';
  return 'cancel';
}

function createAsk(i18n: MainI18n): Ask {
  return ((q: Question) => promptQuestion(i18n, q)) as Ask;
}

async function pickFolder(): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    properties: ['openDirectory', 'createDirectory'],
  };
  const result =
    mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0] ?? null;
}

async function saveZip(defaultName: string): Promise<string | null> {
  const options: Electron.SaveDialogOptions = {
    defaultPath: defaultName,
    filters: [{ name: 'MutumCash Backup', extensions: ['zip'] }],
  };
  const result =
    mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) {
    return null;
  }
  return result.filePath;
}

async function openZip(): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    properties: ['openFile'],
    filters: [{ name: 'MutumCash Backup', extensions: ['zip'] }],
  };
  const result =
    mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0] ?? null;
}

function createWindow(): void {
  const win = new BrowserWindow({
    title: 'MutumCash',
    width: 1200,
    height: 800,
    show: false,
    autoHideMenuBar: process.platform === 'darwin',
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.on('ready-to-show', () => {
    win.show();
  });

  // Hash-based routing never triggers navigation; block external navigations.
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.webContents.setWindowOpenHandler((details) => {
    if (details.url.startsWith('https:')) void shell.openExternal(details.url);
    return { action: 'deny' };
  });

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

if (mode.kind !== 'app') {
  // oxlint-disable-next-line no-console -- keep stdout clean for MCP/CLI protocols
  console.log = console.error;
  app.dock?.hide();
  process.on('SIGTERM', () => app.exit(0));
  process.on('SIGINT', () => app.exit(0));

  app
    .whenReady()
    .then(async () => {
      let targetDbPath: string;
      let folder: BackupFolderRef;
      if (mode.db !== undefined) {
        targetDbPath = mode.db;
        folder = {
          id: 'cli',
          name: basename(mode.db, '.db') || 'MutumCash',
        };
      } else {
        const recents = await readRecents(userDataPath());
        const recent = recents[0];
        if (recent) {
          targetDbPath = join(
            cacheDirFor(userDataPath(), recent.folderId),
            'work.db',
          );
          folder = { id: recent.folderId, name: recent.name };
        } else {
          targetDbPath = join(userDataPath(), DB_FILE);
          folder = { id: 'default', name: 'MutumCash' };
        }
      }

      const context = () =>
        handlerContextFromConfig({
          configFile: backupConfigPath(),
          defaultBackupDir: defaultBackupDir(),
          folder,
          appVersion: app.getVersion(),
        });

      const code = await runHeadless(mode, {
        dbPath: targetDbPath,
        migrationsPath: migrationsPath(),
        context,
        stdin: process.stdin,
        stdout: process.stdout,
        stderr: (m) => {
          process.stderr.write(`${m}\n`);
        },
      });
      app.exit(code);
    })
    .catch((e: unknown) => {
      process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
      app.exit(1);
    });
} else {
  app
    .whenReady()
    .then(async () => {
      electronApp.setAppUserModelId('com.mutumcash.app');

      app.on('browser-window-created', (_, window) => {
        optimizer.watchWindowShortcuts(window);
      });

      const userData = userDataPath();
      const machine = await loadMachine(userData, os.hostname());
      const i18n = createMainI18n(app.getPreferredSystemLanguages());

      nativeTheme.themeSource = loadTheme(themePath());
      registerThemeIpc(ipcMain, {
        native: nativeTheme,
        save: (s) => saveTheme(themePath(), s),
      });

      let menuSeq = 0;

      const handleActionError = (err: unknown): void => {
        console.error(err);
        dialog.showErrorBox(
          i18n.t('common.appName'),
          err instanceof Error ? err.message : String(err),
        );
      };

      const menuActions: MenuActions = {
        newFolder: () =>
          void folderController.create().catch(handleActionError),
        openFolder: () => void folderController.open().catch(handleActionError),
        openRecent: (path) =>
          void folderController.openRecent(path).catch(handleActionError),
        clearRecents: () =>
          void folderController.clearRecents().catch(handleActionError),
        reveal: () => folderController.reveal(),
        saveNow: () =>
          void folderController.publishNow().catch(handleActionError),
        closeFolder: () =>
          void folderController.close().catch(handleActionError),
      };

      const rebuildMenu = async (s: FolderState): Promise<void> => {
        const seq = ++menuSeq;
        if (s.kind === 'open') {
          const session = folderController.session;
          if (session) {
            const res = invokeTyped(session.db, 'settings.get', {});
            if (res.ok && res.data?.language) {
              i18n.setLanguage(res.data.language);
            }
          }
        } else {
          i18n.setLanguage(matchLanguage(app.getPreferredSystemLanguages()));
        }

        const recents =
          s.kind === 'none' ? s.recents : await folderController.recents();
        if (seq !== menuSeq) {
          return;
        }

        const template = buildMenuTemplate({
          platform: process.platform,
          t: i18n.t,
          hasFolder: s.kind === 'open',
          recents,
          actions: menuActions,
        });
        Menu.setApplicationMenu(Menu.buildFromTemplate(template));
      };

      let backup: BackupController | null = null;

      const folderController = new FolderController({
        userData,
        migrationsFolder: migrationsPath(),
        machine,
        appVersion: app.getVersion(),
        now: () => new Date(),
        ask: createAsk(i18n),
        askCloseUnpublished: async () => {
          const { response } = await showMessageBox({
            type: 'warning',
            message: i18n.t('folder.dialogs.closeUnpublished'),
            buttons: [
              i18n.t('folder.dialogs.closeAnyway'),
              i18n.t('common.cancel'),
            ],
            defaultId: 1,
            cancelId: 1,
          });
          return response === 0 ? 'close' : 'cancel';
        },
        pickFolder: () => pickFolder(),
        showError: (key) => {
          dialog.showErrorBox(
            i18n.t('common.appName'),
            i18n.t(key, { defaultValue: key }),
          );
        },
        onState: (s) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(FOLDER_CHANGED_CHANNEL, s);
          }
          void rebuildMenu(s).catch((err) => {
            console.error('Failed to rebuild menu:', err);
          });
        },
        onDataChanged: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(DATA_CHANGED_CHANNEL);
          }
        },
        onSessionChange: (s) => backup?.onSessionChange(s),
        reveal: (folderPath) => {
          void shell.openPath(folderPath).then((err) => {
            if (err) {
              console.error('Failed to reveal folder:', err);
            }
          });
        },
      });
      controller = folderController;

      const activeBackup = createBackupController({
        folders: folderController,
        appVersion: app.getVersion(),
        appSchemaVersion: latestMigration(migrationsPath()),
        now: () => new Date(),
        paths: {
          defaultBackupDir: defaultBackupDir(),
          configFile: backupConfigPath(),
          inspectRoot: inspectWorkRoot(),
        },
        dialogs: { saveZip, openZip, pickFolder },
        notify: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(BACKUP_CHANGED_CHANNEL);
          }
        },
        liveAgents: () => {
          const session = folderController.session;
          if (!session) return [];
          return liveAgentLocks(join(session.folder.cacheDir, 'work.db'));
        },
      });
      backup = activeBackup;
      backupController = activeBackup;

      registerIpc(
        ipcMain,
        () => folderController.session,
        (s) => activeBackup.context(s),
      );
      registerFolderIpc(ipcMain, folderController);
      registerBackupIpc(ipcMain, activeBackup);
      activeBackup.start();

      await folderController.startup();
      createWindow();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    })
    .catch((e: unknown) => {
      dialog.showErrorBox(
        'MutumCash',
        `Startup failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      app.quit();
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (e) => {
    if (!controller || quitDone) {
      return;
    }
    e.preventDefault();
    if (quitInFlight) {
      return;
    }
    quitInFlight = true;
    backupController?.stop();
    void controller
      .quit()
      .catch((err) => {
        console.error('Error during quit:', err);
      })
      .finally(() => {
        quitDone = true;
        app.quit();
      });
  });
}
