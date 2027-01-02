const { app, BrowserWindow, ipcMain, session, shell, Menu, dialog } = require('electron');
const path = require('path');
const extras = require('./extras');
const web = u => /^https?:\/\//i.test(u);
const allowed = ['notifications', 'fullscreen', 'media', 'clipboard-sanitized-write'];

// Same data folder in every version, so updates keep accounts and logins
app.setPath('userData', path.join(app.getPath('appData'), 'multi-accounts'));
if (!app.requestSingleInstanceLock()) app.exit();
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { w.restore(); w.focus(); } });

// Look like a normal browser; some sites reject "Electron"
app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|multi-accounts|MultiAccounts)\/\S+/gi, '').replace(/ Multi Accounts\/\S+/, '');

app.on('session-created', s =>
  s.setPermissionRequestHandler((wc, permission, done) => done(allowed.includes(permission))));

app.on('web-contents-created', (e, contents) => {
  contents.on('will-attach-webview', (ev, prefs, params) => {
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true });
    if (!web(params.src)) ev.preventDefault();
  });
  // Login popups stay inside the same account's session
  if (contents.getType() === 'webview')
    contents.setWindowOpenHandler(({ url }) => {
      if (web(url) || url === 'about:blank') return { action: 'allow' };
      if (url.startsWith('mailto:')) shell.openExternal(url);
      return { action: 'deny' };
    });
});

ipcMain.handle('wipe', async (e, id) => {
  const s = session.fromPartition('persist:' + id);
  await s.clearStorageData(); await s.clearCache();
});

function createWindow(show) {
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 420, minHeight: 500, autoHideMenuBar: true,
    webPreferences: { webviewTag: true, nodeIntegration: true, contextIsolation: false }
  });
  win.loadFile(path.join(__dirname, 'index.html'), show === undefined ? {} : { query: { show } });
}
ipcMain.on('new-window', (e, show) => createWindow(show));

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'App', submenu: [
      { label: 'New window', accelerator: 'CmdOrCtrl+N', click: () => createWindow('') },
      { label: 'Show/hide sidebar', accelerator: 'CmdOrCtrl+B',
        click: (i, w) => w && w.webContents.send('sidebar') },
      extras.adsMenu(), { role: 'togglefullscreen' }, { role: 'quit' }
    ] },
    { role: 'editMenu' }
  ]));
  createWindow();
  extras.startAdblock().catch(e => console.error('Ad blocker:', e.message));
  if (app.isPackaged) autoUpdate();
});

// Asks before downloading; the sidebar button keeps the update reachable
let update = { state: 'idle' };
function setUpdate(next) {
  update = next;
  BrowserWindow.getAllWindows().forEach(w => w.webContents.send('update', update));
}
ipcMain.handle('update-state', () => app.isPackaged ? update : null);

function autoUpdate() {
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  let version, asked;
  const busy = () => ['downloading', 'ready'].includes(update.state);
  const check = () => busy() || autoUpdater.checkForUpdates().catch(() => {});
  const download = () => {
    setUpdate({ state: 'downloading', version, percent: 0 });
    autoUpdater.downloadUpdate().catch(() => {});
  };
  const ask = async (message, yes) => (await dialog.showMessageBox(
    { message, buttons: [yes, 'Later'], cancelId: 1 })).response === 0;

  autoUpdater.on('update-available', async info => {
    version = info.version;
    const mb = Math.ceil((info.files?.[0]?.size || 0) / 1048576);
    setUpdate({ state: 'available', version, mb });
    if (asked === version) return;
    asked = version;
    if (await ask(`Version ${version} is available (up to ${mb} MB). Download now?`, 'Download')
        && update.state === 'available') download();
  });
  autoUpdater.on('update-not-available', () => setUpdate({ state: 'latest' }));
  autoUpdater.on('download-progress', p =>
    setUpdate({ state: 'downloading', version, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', async () => {
    setUpdate({ state: 'ready', version });
    if (await ask(`Version ${version} is ready. Restart now?`, 'Restart')) autoUpdater.quitAndInstall();
  });
  autoUpdater.on('error', () => setUpdate({ state: 'error' }));
  ipcMain.on('update-action', () => {
    if (update.state === 'available') download();
    else if (update.state === 'ready') autoUpdater.quitAndInstall();
    else check();
  });
  check();
  setInterval(check, 60 * 60 * 1000);
}

app.on('window-all-closed', () => app.quit());
