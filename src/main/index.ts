import {
  app,
  dialog,
  shell,
  BrowserWindow,
  ipcMain,
  nativeTheme,
} from 'electron';
import { openDb, type Db } from '@core/db/client';
import { watchExternalChanges } from '@core/watch';
import { DATA_CHANGED_CHANNEL, registerIpc } from './ipc';
import { dbPath, migrationsPath, themePath } from './paths';
import {
  loadTheme,
  registerThemeIpc,
  saveTheme,
  windowBackground,
} from './theme';
import { join } from 'path';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import icon from '../../resources/icon.png?asset';

let mainWindow: BrowserWindow | null = null;
let db: Db | null = null;
let stopWatch: (() => void) | null = null;

function createWindow(): void {
  // Create the browser window.
  const win = new BrowserWindow({
    title: 'MutumCash',
    width: 1200,
    height: 800,
    show: false,
    autoHideMenuBar: true,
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

  // Roteamento é por hash (não dispara will-navigate): bloqueia qualquer navegação.
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.webContents.setWindowOpenHandler((details) => {
    if (details.url.startsWith('https:')) void shell.openExternal(details.url);
    return { action: 'deny' };
  });

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app
  .whenReady()
  .then(() => {
    // Set app user model id for windows
    electronApp.setAppUserModelId('com.mutumcash.app');

    // Default open or close DevTools by F12 in development
    // and ignore CommandOrControl + R in production.
    // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window);
    });

    try {
      db = openDb(dbPath(), migrationsPath());
    } catch (e) {
      dialog.showErrorBox(
        'MutumCash',
        `Could not open the database: ${e instanceof Error ? e.message : String(e)}`,
      );
      app.quit();
      return;
    }
    registerIpc(ipcMain, db);
    stopWatch = watchExternalChanges(db, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(DATA_CHANGED_CHANNEL);
      }
    });

    nativeTheme.themeSource = loadTheme(themePath());
    registerThemeIpc(ipcMain, {
      native: nativeTheme,
      save: (s) => saveTheme(themePath(), s),
    });

    createWindow();

    app.on('activate', function () {
      // On macOS it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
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

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  stopWatch?.();
  stopWatch = null;
  if (db) {
    db.$client.close();
    db = null;
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
