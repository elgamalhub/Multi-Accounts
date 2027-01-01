const { app, BrowserWindow, ipcMain, session, shell, Menu, dialog } = require('electron');
const path = require('path');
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
      { role: 'togglefullscreen' }, { role: 'quit' }
    ] },
    { role: 'editMenu' }
  ]));
  createWindow();
  if (app.isPackaged) autoUpdate();
});

// Checks GitHub Releases at start and hourly, downloads in the background
function autoUpdate() {
  const { autoUpdater } = require('electron-updater');
  autoUpdater.on('error', err => console.error('Update failed:', err.message));
  autoUpdater.on('update-downloaded', async info => {
    const { response } = await dialog.showMessageBox({
      message: `Version ${info.version} is ready`, buttons: ['Restart now', 'Later'], cancelId: 1
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 60 * 60 * 1000);
}
app.on('window-all-closed', () => app.quit());
