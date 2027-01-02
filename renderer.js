const { ipcRenderer } = require('electron');
const $ = id => document.getElementById(id);
let accounts = JSON.parse(localStorage.accounts || '[]');
let focused = null, editing = null, dragged = null;
const query = new URLSearchParams(location.search).get('show');
const main = query === null;   // only the main window remembers its selection
const shown = new Set(main
  ? JSON.parse(localStorage.shown || 'null') || accounts.filter(a => a.open).map(a => a.id)
  : query.split(',').filter(Boolean));
const panes = new Map();
const save = () => localStorage.accounts = JSON.stringify(accounts);
const saveShown = () => { if (main) localStorage.shown = JSON.stringify([...shown]); };
const newWindow = ids => ipcRenderer.send('new-window', ids.join(','));

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}
const btn = (text, title, onclick) => el('button', { textContent: text, title, onclick });

// Panes are created once and only hidden, so pages don't reload
function makePane(a) {
  const view = el('webview');
  view.setAttribute('partition', 'persist:' + a.id);   // separate login per account
  view.setAttribute('allowpopups', '');
  view.setAttribute('src', a.url);
  const title = el('b');
  let zoom = 1;
  const setZoom = d => { zoom = Math.min(2, Math.max(0.5, zoom + d)); view.setZoomFactor(zoom); };
  const mute = btn('🔊', 'Mute', () => {
    view.setAudioMuted(!view.isAudioMuted());
    mute.textContent = view.isAudioMuted() ? '🔇' : '🔊';
  });
  const pane = el('section', {}, el('header', {}, title,
    btn('◀', 'Back', () => view.canGoBack() && view.goBack()),
    btn('⟳', 'Reload', () => view.reload()),
    btn('⌂', 'Home', () => view.loadURL(accounts.find(x => x.id === a.id).url)),
    btn('−', 'Zoom out', () => setZoom(-0.1)), btn('+', 'Zoom in', () => setZoom(0.1)), mute,
    btn('⤓', 'Download video/audio from this page', () => ipcRenderer.send('download', a.id, view.getURL())),
    btn('↗', 'Open in new window', () => newWindow([a.id])),
    btn('—', 'Hide', () => { shown.delete(a.id); focused = null; saveShown(); render(); }),
    btn('⛶', 'Full view / restore', () => { focused = focused === a.id ? null : a.id; render(); })
  ), view);
  $('grid').append(pane);
  panes.set(a.id, { pane, view, title });
}

// Drop the dragged account after/before the target, or at the end of a group
function move(group, target) {
  const a = accounts.find(x => x.id === dragged);
  if (!a || a === target) return;
  const from = accounts.indexOf(a), to = accounts.indexOf(target);
  accounts.splice(from, 1);
  a.group = group;
  if (target) accounts.splice(accounts.indexOf(target) + (from < to ? 1 : 0), 0, a);
  else accounts.push(a);
  save(); render();
}

function droppable(n, group, target) {
  n.ondragover = e => { e.preventDefault(); n.classList.add('over'); };
  n.ondragleave = () => n.classList.remove('over');
  n.ondrop = e => { e.preventDefault(); move(group, target); };
}

function show(ids, on) {
  ids.forEach(id => on ? shown.add(id) : shown.delete(id));
  focused = null; saveShown(); render();
}
const only = ids => { shown.clear(); show(ids, true); };
const act = (text, title, fn) => btn(text, title, e => { e.stopPropagation(); fn(); });
const picked = new Set();
const collapsed = new Set(JSON.parse(localStorage.collapsed || '[]'));

let naming = null;
function askGroup(current, done) {
  naming = done;
  $('gname').value = current;
  $('gdlg').returnValue = '';
  $('gdlg').showModal();
}
$('gdlg').onclose = () => {
  const name = $('gname').value.trim();
  if ($('gdlg').returnValue === 'ok' && name) { naming(name); save(); render(); }
};
function regroup(ids, name) {
  accounts.forEach(a => { if (ids.includes(a.id)) a.group = name; });
}

function updatePane(a, order) {
  if (shown.has(a.id) && !panes.has(a.id)) makePane(a);
  const p = panes.get(a.id);
  if (!p) return;
  p.title.textContent = a.name;
  p.pane.style.setProperty('--c', a.color);
  p.pane.style.order = order;   // reorder without reloading the page
  p.pane.classList.toggle('off', focused ? focused !== a.id : !shown.has(a.id));
}

// Click: open alone. Ctrl/Cmd+click: select several
function row(a) {
  const r = el('div', { className: 'row', draggable: true, title: a.name },
    el('span', { className: 'av', textContent: a.name.charAt(0).toUpperCase() }),
    el('span', { className: 'name', textContent: a.name }),
    act(shown.has(a.id) ? '−' : '◫', shown.has(a.id) ? 'Hide' : 'Add side by side', () => show([a.id], !shown.has(a.id))),
    act('✎', 'Edit', () => openForm(a)), act('✕', 'Delete', () => remove(a)));
  r.style.setProperty('--c', a.color);
  r.classList.toggle('on', shown.has(a.id));
  r.classList.toggle('picked', picked.has(a.id));
  r.onclick = e => {
    if (e.ctrlKey || e.metaKey) {
      picked.has(a.id) ? picked.delete(a.id) : picked.add(a.id);
      render();
    } else { picked.clear(); only([a.id]); }
  };
  r.ondragstart = () => dragged = a.id;
  droppable(r, a.group || '', a);
  return r;
}

function header(g, members) {
  const ids = members.map(a => a.id);
  const head = el('div', { className: 'row group', title: g + ' (' + ids.length + ')' },
    el('span', { className: 'av', textContent: '▾' }),
    el('span', { className: 'name', textContent: g + ' (' + ids.length + ')' }),
    act('◫', 'Show whole group', () => only(ids)),
    act('↗', 'Group in new window', () => newWindow(ids)),
    act('✎', 'Rename group', () => askGroup(g, name => regroup(ids, name))),
    act('✕', 'Ungroup (keeps accounts)', () => { regroup(ids, ''); save(); render(); }));
  head.classList.toggle('closed', collapsed.has(g));
  head.onclick = () => {
    collapsed.has(g) ? collapsed.delete(g) : collapsed.add(g);
    localStorage.collapsed = JSON.stringify([...collapsed]);
    render();
  };
  droppable(head, g);
  return head;
}

function render() {
  $('list').replaceChildren();
  const groups = [...new Set(accounts.map(a => a.group || ''))];
  $('groups').replaceChildren(...groups.filter(Boolean).map(g => el('option', { value: g })));
  let order = 0;
  for (const g of groups) {
    const members = accounts.filter(a => (a.group || '') === g);
    if (g) $('list').append(header(g, members));
    for (const a of members) {
      updatePane(a, order++);
      if (g && collapsed.has(g)) continue;
      const r = row(a);
      if (g) { r.classList.add('member'); r.style.setProperty('--g', members[0].color); }
      $('list').append(r);
    }
  }
  $('bar').classList.toggle('show', picked.size > 0);
  layout();
}

function layout() {
  const n = [...panes.values()].filter(p => !p.pane.classList.contains('off')).length || 1;
  const fit = Math.max(1, Math.floor($('grid').clientWidth / 380));
  const choice = localStorage.layout || 'auto';
  const cols = focused ? 1 : choice === 'auto' ? Math.min(n, fit) : +choice;
  $('grid').style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
}

function openForm(a) {
  editing = a;
  $('name').value = a?.name || '';
  $('url').value = a?.url || accounts.at(-1)?.url || '';
  $('group').value = a?.group || '';
  $('color').value = a?.color || '#2f7de1';
  $('dlg').returnValue = '';
  $('dlg').showModal();
}

$('dlg').onclose = () => {
  if ($('dlg').returnValue !== 'ok') return;
  let url = $('url').value.trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const data = { name: $('name').value.trim(), url, color: $('color').value, group: $('group').value.trim() };
  if (editing) {
    if (url !== editing.url) panes.get(editing.id)?.view.loadURL(url);
    Object.assign(editing, data);
  } else {
    const id = crypto.randomUUID();
    accounts.push({ id, ...data });
    shown.add(id); saveShown();
  }
  save(); render();
};

async function remove(a) {
  if (!confirm(`Delete "${a.name}" and sign it out on this computer?`)) return;
  panes.get(a.id)?.pane.remove();
  panes.delete(a.id);
  accounts = accounts.filter(x => x !== a);
  if (focused === a.id) focused = null;
  save(); render();
  await ipcRenderer.invoke('wipe', a.id);
}

$('mkgroup').onclick = () => askGroup('', name => { regroup([...picked], name); picked.clear(); });
$('together').onclick = () => { const ids = [...picked]; picked.clear(); only(ids); };
$('win').onclick = () => newWindow([]);
const toggle = () => document.body.classList.toggle('mini') ? localStorage.mini = '1' : delete localStorage.mini;
$('toggle').onclick = toggle;
ipcRenderer.on('sidebar', toggle);
document.body.classList.toggle('mini', !!localStorage.mini);
document.addEventListener('dragend', () => render());
// Keep all windows in step
window.addEventListener('storage', e => {
  if (e.key !== 'accounts') return;
  accounts = JSON.parse(e.newValue || '[]');
  for (const [id, p] of panes)
    if (!accounts.some(a => a.id === id)) { p.pane.remove(); panes.delete(id); }
  render();
});
$('add').onclick = () => openForm(null);
$('layout').value = localStorage.layout || 'auto';
$('layout').onchange = () => { localStorage.layout = $('layout').value; layout(); };
new ResizeObserver(layout).observe($('grid'));
render();

function showUpdate(u) {
  if (!u) return;   // not the installed app
  const text = {
    idle: 'Check for updates', latest: 'Up to date', error: 'Update failed, retry',
    available: `Download ${u.version} (${u.mb} MB)`,
    downloading: `Downloading ${u.percent}%`, ready: `Restart to install ${u.version}`
  }[u.state];
  const b = $('update');
  b.hidden = false;
  b.title = text;
  b.querySelector('.text').textContent = text;
  b.classList.toggle('new', u.state === 'available' || u.state === 'ready');
}
$('update').onclick = () => ipcRenderer.send('update-action');
ipcRenderer.on('update', (e, u) => showUpdate(u));
ipcRenderer.invoke('update-state').then(showUpdate);

ipcRenderer.on('download-status', (e, text) => {
  $('dl').hidden = !text;
  $('dl').title = text;
  $('dl').querySelector('.text').textContent = text;
});
$('dl').onclick = () => ipcRenderer.send('download-cancel');
