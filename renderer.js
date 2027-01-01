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
    btn('↗', 'Open in new window', () => newWindow([a.id])),
    btn('—', 'Hide', () => { shown.delete(a.id); focused = null; saveShown(); render(); }),
    btn('⛶', 'Full view / restore', () => { focused = focused === a.id ? null : a.id; render(); })
  ), view);
  $('grid').append(pane);
  panes.set(a.id, { pane, view, title });
}

// Drop the dragged account before the target, or at the end of a group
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

function row(a, order) {
  if (shown.has(a.id) && !panes.has(a.id)) makePane(a);
  const p = panes.get(a.id);
  if (p) {
    p.title.textContent = a.name;
    p.pane.style.setProperty('--c', a.color);
    p.pane.style.order = order;   // reorder without reloading the page
    p.pane.classList.toggle('off', focused ? focused !== a.id : !shown.has(a.id));
  }
  const check = el('input', { type: 'checkbox', checked: shown.has(a.id),
    onchange: () => show([a.id], check.checked) });
  const label = el('label', {}, check, a.name);
  label.style.setProperty('--c', a.color);
  const r = el('div', { className: 'row', draggable: true, style: 'margin-bottom:6px' }, label,
    btn('✎', 'Edit', () => openForm(a)), btn('✕', 'Delete', () => remove(a)));
  r.ondragstart = () => dragged = a.id;
  droppable(r, a.group || '', a);
  return r;
}

function render() {
  $('list').replaceChildren();
  const groups = [...new Set(accounts.map(a => a.group || ''))];
  $('groups').replaceChildren(...groups.filter(Boolean).map(g => el('option', { value: g })));
  let order = 0;
  for (const g of groups) {
    const members = accounts.filter(a => (a.group || '') === g);
    const ids = members.map(a => a.id);
    const head = el('div', { className: 'row group' },
      btn(g || 'No group', 'Show only this group', () => { shown.clear(); show(ids, true); }),
      btn('↗', 'Open group in new window', () => newWindow(ids)));
    droppable(head, g);
    if (groups.length > 1 || g) $('list').append(head);
    for (const a of members) $('list').append(row(a, order++));
  }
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
