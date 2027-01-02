const { app, BrowserWindow, ipcMain, session, dialog, net, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const data = f => path.join(app.getPath('userData'), f);

// ---- Ad blocker (Ghostery). Off switch lives in the App menu ----
const offFile = () => data('adblock-off');
const sessions = new Set();
let blocker;
const adsOn = () => !fs.existsSync(offFile());
function block(s) {
  // The library registers these once per session, which Electron rejects the second time
  for (const c of ['inject-cosmetic-filters', 'is-mutation-observer-enabled'])
    ipcMain.removeHandler('@ghostery/adblocker/' + c);
  try { blocker.enableBlockingInSession(s); } catch (e) { console.error(e.message); }
}
app.on('session-created', s => { sessions.add(s); if (blocker) block(s); });
async function startAdblock() {
  if (!adsOn()) return;
  const { ElectronBlocker } = require('@ghostery/adblocker-electron');
  blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
    path: data('adblock.bin'), read: fs.promises.readFile, write: fs.promises.writeFile });
  sessions.forEach(block);
}
const adsMenu = () => ({ label: 'Block ads (restart to apply)', type: 'checkbox', checked: adsOn(),
  click: i => i.checked ? fs.rmSync(offFile(), { force: true }) : fs.writeFileSync(offFile(), '') });

// ---- Downloader (yt-dlp + ffmpeg) ----
let job = null;
const tool = () => data('yt-dlp.exe');
const say = text => BrowserWindow.getAllWindows().forEach(w => w.webContents.send('download-status', text));
const choose = async (message, buttons) =>
  (await dialog.showMessageBox({ message, buttons, cancelId: buttons.length - 1 })).response;

function run(args, onData) {
  return new Promise((ok, fail) => {
    // Electron doubles as the JavaScript runtime that YouTube needs
    job = spawn(tool(), ['--js-runtimes', 'node:' + process.execPath, '--no-playlist', ...args],
      { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8' } });
    let out = '', err = '';
    job.stdout.on('data', d => { out += d; onData?.(String(d)); });
    job.stderr.on('data', d => err += d);
    job.on('error', fail);
    job.on('close', code => code === 0 ? ok(out) : fail(new Error(err.slice(-400) || 'Cancelled')));
  });
}

async function cookieFile(id) {
  const list = await session.fromPartition('persist:' + id).cookies.get({});
  const lines = list.map(c => [c.domain, c.domain.startsWith('.') ? 'TRUE' : 'FALSE', c.path,
    c.secure ? 'TRUE' : 'FALSE', Math.floor(c.expirationDate || 0), c.name, c.value].join('\t'));
  const file = data('cookies.tmp');
  fs.writeFileSync(file, '# Netscape HTTP Cookie File\n' + lines.join('\n'));
  return file;
}

let busy = false;
async function download(id, url) {
  if (process.platform !== 'win32') return choose('Downloading works on Windows only.', ['OK']);
  let cookies;
  try {
    if (!fs.existsSync(tool())) {
      if (await choose('The downloader is needed once (about 20 MB).', ['Get it', 'Cancel'])) return;
      say('Getting downloader…');
      const r = await net.fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe');
      if (!r.ok) throw new Error('Could not get the downloader');
      fs.writeFileSync(tool(), Buffer.from(await r.arrayBuffer()));
    }
    say('Reading qualities…');
    cookies = await cookieFile(id);
    const info = JSON.parse(await run(['--cookies', cookies, '-J', url]));
    const heights = [...new Set((info.formats || []).filter(f => f.vcodec !== 'none' && f.height)
      .map(f => f.height))].sort((a, b) => b - a);
    const labels = [...(heights.length ? heights.map(h => h + 'p') : ['Best']), 'Audio only (MP3)', 'Cancel'];
    const i = await choose(info.title || url, labels);
    if (i === labels.length - 1) return;
    const h = heights[i];
    const format = labels[i].startsWith('Audio') ? ['-x', '--audio-format', 'mp3']
      : h ? ['-f', `bv*[height=${h}]+ba/b[height=${h}]`, '--merge-output-format', 'mp4/mkv'] : [];
    const ffmpeg = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
    const dir = app.getPath('downloads');
    await run(['--cookies', cookies, '--ffmpeg-location', ffmpeg, '--newline', ...format,
      '-P', dir, '-o', '%(title).80B [%(id)s] %(height)sp.%(ext)s', url],
      d => { const p = d.match(/([\d.]+)%/); if (p) say(`Downloading ${p[1]}% (click to cancel)`); });
    if (!await choose('Download finished.', ['Open folder', 'Close'])) shell.openPath(dir);
  } catch (e) {
    if (e.message === 'Cancelled') return;
    if (!await choose('Download failed:\n' + e.message, ['Refresh downloader next time', 'Close']))
      fs.rmSync(tool(), { force: true });
  } finally {
    if (cookies) fs.rmSync(cookies, { force: true });
  }
}

ipcMain.on('download', async (e, id, url) => {
  if (busy) return choose('One download at a time.', ['OK']);
  busy = true;
  try { await download(id, url); } finally { busy = false; job = null; say(''); }
});
ipcMain.on('download-cancel', () => job?.kill());

module.exports = { startAdblock, adsMenu };
