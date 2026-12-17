import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import type { BackupKind, BatchOp, DesktopInfo, StoreName } from '../src/desktop/desktopApi';
import { BackupManager } from './backup';
import { CaseNoteDb, DataCorruptError, DataTooNewError, SCHEMA_VERSION } from './db';

const APP_TITLE = '立案進度紀錄筆記';
const DB_FILE = 'casenote.db';
const LEGACY_JSON = 'casenote-data.json';

/* -------------------------------------------------------------------------- */
/* Data folder: next to the exe, so the app is portable and updates never     */
/* touch it (replacing the exe leaves CaseNoteData\ alone).                   */
/* -------------------------------------------------------------------------- */
const startupNotices: string[] = [];

function isWritableDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function resolveDataDir(): string {
  if (process.env.CASENOTE_DATA_DIR) return path.resolve(process.env.CASENOTE_DATA_DIR);
  const baseDir =
    process.env.PORTABLE_EXECUTABLE_DIR ||
    (app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath());
  const preferred = path.join(baseDir, 'CaseNoteData');
  if (isWritableDir(preferred)) return preferred;
  const fallback = path.join(app.getPath('appData'), 'CaseNote', 'CaseNoteData');
  fs.mkdirSync(fallback, { recursive: true });
  startupNotices.push(
    `程式所在資料夾（${baseDir}）無法寫入，資料改存於：${fallback}。建議把 CaseNote 放到可寫入的位置（例如 D:\\CaseNote 或隨身碟）。`
  );
  return fallback;
}

const dataDir = resolveDataDir();
const dbPath = path.join(dataDir, DB_FILE);
const backupDir = path.join(dataDir, 'backups');
// Keep Chromium's profile (preferences, layout, crash-recovery draft) with the data.
app.setPath('userData', path.join(dataDir, 'profile'));

// One running instance per data folder (the lock lives in userData).
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const db = new CaseNoteDb(dbPath);
let backups: BackupManager | null = null;
let mainWindow: BrowserWindow | null = null;

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
    d.getMinutes()
  )}${p(d.getSeconds())}`;
}

/* -------------------------------------------------------------------------- */
/* Opening the database safely                                                */
/* -------------------------------------------------------------------------- */
async function openDatabaseOrExit(): Promise<boolean> {
  backups = new BackupManager(() => db, backupDir);

  for (;;) {
    try {
      const { fileVersion } = db.open();
      let upgradeBackupTaken = false;

      if (fileVersion >= 1 && db.needsMigration()) {
        // Schema change: copy the data aside before touching it.
        backups.create('pre-upgrade', { force: true });
        upgradeBackupTaken = true;
      }
      db.migrate();

      const appVersion = app.getVersion();
      const lastVersion = db.getMeta('last_app_version');
      if (lastVersion && lastVersion !== appVersion) {
        if (!upgradeBackupTaken) backups.create('pre-upgrade', { force: true });
        startupNotices.push(
          `已由 v${lastVersion} 更新為 v${appVersion}，更新前的資料已自動備份到 backups 資料夾。`
        );
      }
      db.setMeta('last_app_version', appVersion);
      return true;
    } catch (err) {
      db.close();
      if (err instanceof DataTooNewError) {
        await dialog.showMessageBox({
          type: 'error',
          title: APP_TITLE,
          message: '這份資料是由較新版本的 CaseNote 建立的',
          detail: `${err.message}。\n\n為了避免損壞資料，本版本不會開啟它。請改用新版 CaseNote。\n\n資料位置：${dbPath}`,
        });
        return false;
      }

      const latest = backups.latestVerified();
      const detail =
        `${err instanceof Error ? err.message : String(err)}\n\n資料位置：${dbPath}` +
        (latest
          ? `\n\n可以從最近一份完好的備份還原：\n${path.basename(latest)}\n（損壞的檔案會改名保留，不會刪除）`
          : '\n\n找不到可用的備份。');
      const buttons = latest ? ['從最近的備份還原', '開啟資料夾', '結束'] : ['開啟資料夾', '結束'];
      const { response } = await dialog.showMessageBox({
        type: 'error',
        title: APP_TITLE,
        message: err instanceof DataCorruptError ? '資料檔無法正常開啟' : '開啟資料時發生錯誤',
        detail,
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
      });
      const choice = buttons[response];
      if (choice === '從最近的備份還原' && latest) {
        fs.renameSync(dbPath, `${dbPath}.corrupt-${stamp()}`);
        fs.copyFileSync(latest, dbPath);
        startupNotices.push(
          `資料檔損壞，已從備份 ${path.basename(latest)} 還原；損壞的原檔已改名保留在資料夾中。`
        );
        continue;
      }
      if (choice === '開啟資料夾') await shell.openPath(dataDir);
      return false;
    }
  }
}

function readLegacyImport(): DesktopInfo['legacyImport'] {
  const file = path.join(dataDir, LEGACY_JSON);
  try {
    if (!fs.existsSync(file) || !db.isEmpty()) return null;
    const content = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(content) as { cases?: unknown[]; notebooks?: unknown[] };
    const has =
      (Array.isArray(parsed.cases) && parsed.cases.length > 0) ||
      (Array.isArray(parsed.notebooks) && parsed.notebooks.length > 0);
    return has ? { path: file, content } : null;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* IPC                                                                        */
/* -------------------------------------------------------------------------- */
function trusted(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? '';
  const devUrl = process.env.CASENOTE_DEV_URL;
  if (!url.startsWith('file://') && !(devUrl && url.startsWith(devUrl))) {
    throw new Error('拒絕來自外部頁面的要求');
  }
}

function handle<A extends unknown[], R>(
  channel: string,
  fn: (...args: A) => R | Promise<R>
): void {
  ipcMain.handle(channel, (event, ...args) => {
    trusted(event);
    return fn(...(args as A));
  });
}

function registerIpc(): void {
  const bm = () => {
    if (!backups) throw new Error('備份模組尚未啟動');
    return backups;
  };

  handle('app:info', (): DesktopInfo => {
    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(dbPath).size;
    } catch {
      // ignore
    }
    return {
      appVersion: app.getVersion(),
      schemaVersion: SCHEMA_VERSION,
      dataDir,
      dbPath,
      backupDir,
      dbSizeBytes,
      startupNotices: [...startupNotices],
      legacyImport: readLegacyImport(),
    };
  });

  handle('db:loadAll', () => db.loadAll());
  handle('db:get', (store: StoreName, id: string) => db.get(store, id));
  handle('db:batch', (ops: BatchOp[]) => db.batch(ops));

  handle('backup:list', () => bm().listDetailed());
  handle('backup:create', (kind: BackupKind) => {
    if (kind !== 'manual' && kind !== 'pre-import') throw new Error('不支援的備份類型');
    return bm().create(kind, { force: true });
  });
  handle('backup:restore', (name: string) => {
    const b = bm();
    const src = b.resolve(name);
    // Validates the chosen file before anything else is touched.
    const tmp = `${dbPath}.restore-tmp`;
    fs.copyFileSync(src, tmp);
    try {
      const probe = new CaseNoteDb(tmp);
      probe.open();
      probe.close();
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`備份檔無法使用：${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      b.create('pre-restore', { force: true });
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw err;
    }
    b.stop();
    db.close();
    try {
      fs.renameSync(tmp, dbPath);
    } finally {
      // Reopen whatever is now in place (restored copy, or the untouched original).
      fs.rmSync(tmp, { force: true });
      db.open();
      if (db.needsMigration()) {
        b.create('pre-upgrade', { force: true });
        db.migrate();
      }
      db.setMeta('last_app_version', app.getVersion());
      // Restoring changes data: the next automatic backup should capture it.
      db.setMeta('change_seq', String(db.changeSeq() + 1));
      b.start();
    }
  });
  handle('backup:getSettings', () => bm().getSettings());
  handle('backup:setSettings', (next: { intervalMin?: number; secondaryDir?: string }) =>
    bm().setSettings(next)
  );
  handle('backup:chooseSecondaryDir', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '選擇異地備份資料夾（例如雲端硬碟同步資料夾、隨身碟或 NAS）',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  handle('backup:status', () => bm().getStatus());

  handle('app:openFolder', async (which: 'data' | 'backup' | 'secondary') => {
    const target =
      which === 'data'
        ? dataDir
        : which === 'backup'
        ? backupDir
        : bm().getSettings().secondaryDir;
    if (!target) return;
    fs.mkdirSync(target, { recursive: true });
    await shell.openPath(target);
  });

  handle('app:markLegacyImported', () => {
    const file = path.join(dataDir, LEGACY_JSON);
    if (fs.existsSync(file)) {
      fs.renameSync(file, path.join(dataDir, `casenote-data.imported-${stamp()}.json`));
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Window                                                                     */
/* -------------------------------------------------------------------------- */
function createWindow(): void {
  const indexHtml = path.join(__dirname, '..', '..', 'dist', 'index.html');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: APP_TITLE,
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const devUrl = process.env.CASENOTE_DEV_URL;
    if (url.startsWith('file://') || (devUrl && url.startsWith(devUrl))) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });

  // Right-click menu (Electron has none by default): cut / copy / paste etc.
  mainWindow.webContents.on('context-menu', (_e, params) => {
    const win = mainWindow;
    if (!win) return;
    const flags = params.editFlags;
    const items: MenuItemConstructorOptions[] = [];
    const link = /^https?:\/\//i.test(params.linkURL) ? params.linkURL : '';
    if (link) {
      items.push(
        { label: '開啟連結', click: () => void shell.openExternal(link) },
        { label: '複製連結網址', click: () => clipboard.writeText(link) },
        { type: 'separator' }
      );
    }
    if (params.mediaType === 'image') {
      items.push(
        { label: '複製圖片', click: () => win.webContents.copyImageAt(params.x, params.y) },
        { type: 'separator' }
      );
    }
    if (params.isEditable) {
      items.push(
        { label: '復原', role: 'undo', accelerator: 'CmdOrCtrl+Z', enabled: flags.canUndo },
        { label: '取消復原', role: 'redo', accelerator: 'CmdOrCtrl+Y', enabled: flags.canRedo },
        { type: 'separator' },
        { label: '剪下', role: 'cut', accelerator: 'CmdOrCtrl+X', enabled: flags.canCut },
        { label: '複製', role: 'copy', accelerator: 'CmdOrCtrl+C', enabled: flags.canCopy },
        { label: '貼上', role: 'paste', accelerator: 'CmdOrCtrl+V', enabled: flags.canPaste },
        { label: '貼上純文字', role: 'pasteAndMatchStyle', accelerator: 'CmdOrCtrl+Shift+V', enabled: flags.canPaste },
        { label: '刪除', role: 'delete', enabled: flags.canDelete },
        { type: 'separator' },
        { label: '全選', role: 'selectAll', accelerator: 'CmdOrCtrl+A', enabled: flags.canSelectAll }
      );
    } else if (params.selectionText.trim()) {
      items.push({ label: '複製', role: 'copy', accelerator: 'CmdOrCtrl+C' });
    }
    while (items.length && items[items.length - 1].type === 'separator') items.pop();
    if (items.length === 0) return;
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  // Closing the window: let the page write any pending edits first.
  let closeApproved = false;
  mainWindow.on('close', (e) => {
    if (closeApproved || !mainWindow) return;
    e.preventDefault();
    const win = mainWindow;
    void requestRendererFlush(win).finally(() => {
      closeApproved = true;
      if (!win.isDestroyed()) win.close();
    });
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.CASENOTE_DEV_URL) {
    void mainWindow.loadURL(process.env.CASENOTE_DEV_URL);
  } else {
    void mainWindow.loadFile(indexHtml);
  }
}

let flushSeq = 0;
function requestRendererFlush(win: BrowserWindow): Promise<void> {
  return new Promise((resolve) => {
    const wc = win.webContents;
    if (wc.isDestroyed() || wc.isCrashed()) {
      resolve();
      return;
    }
    const token = `flush-${++flushSeq}`;
    const done = (_e: unknown, t: string) => {
      if (t !== token) return;
      finish();
    };
    const finish = () => {
      clearTimeout(timer);
      ipcMain.removeListener('app:flush-done', done);
      resolve();
    };
    // Never let a hung page keep the app from closing.
    const timer = setTimeout(finish, 4000);
    ipcMain.on('app:flush-done', done);
    wc.send('app:flush-request', token);
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

let shuttingDown = false;
app.on('before-quit', () => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    if (backups && db.isOpen()) {
      backups.stop();
      backups.create('exit');
    }
  } catch {
    // never block quitting because of a backup problem
  }
  db.close();
});

app.on('window-all-closed', () => app.quit());

void app.whenReady().then(async () => {
  const ok = await openDatabaseOrExit();
  if (!ok) {
    app.exit(1);
    return;
  }
  registerIpc();
  createWindow();
  // Daily backup after the window is up, so it never delays opening.
  setTimeout(() => {
    if (shuttingDown || !db.isOpen()) return;
    backups?.ensureDailyBackup();
    backups?.start();
  }, 5000);
});
