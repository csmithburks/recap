// App shell: navigation, router, global recording pill, sync indicator, keyboard shortcuts.
import { h, icon, toast, prompt, confirmBox, $ } from './ui.js';
import { meetings, folders, seedDefaults, onChange, templates } from './store.js';
import { getSettings, applyTheme } from './settings.js';
import { kick } from './transcriber.js';
import { session, activeMeetingId, recorderState, stopRecording } from './session.js';
import { startAutoSync, syncEvents, syncConfigured, syncNow } from './sync.js';
import { fmtTime } from './ai.js';

let current = null;   // current view {destroy, refresh}
let seed = null;
export function navigate(hash, opts = {}) { seed = opts.seed || null; if (location.hash === hash) route(); else location.hash = hash; }
export const takeSeed = () => { const s = seed; seed = null; return s; };

export async function newNote(partial = {}) {
  const s = getSettings();
  const { plannedStart, ...rest } = partial;
  const m = await meetings.create({ templateId: s.defaultTemplate, ...rest, plannedStart: plannedStart || null });
  navigate(`#/m/${m.id}`);
  return m;
}

const NAV = [
  ['#/', 'home', 'Notes'], ['#/ask', 'chat', 'Ask'], ['#/people', 'people', 'People'], ['#/templates', 'template', 'Templates'], ['#/settings', 'gear', 'Settings'],
];

// "Install app" support (Chrome/Edge). iPhone uses Safari's Share → Add to Home Screen.
let installEvent = null;
const installBtn = h('button', { class: 'btn block', hidden: true, onclick: () => installApp() }, icon('download', 16), 'Install Recap app');
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; installBtn.hidden = false; window.dispatchEvent(new Event('install-available')); });
window.addEventListener('appinstalled', () => { installEvent = null; installBtn.hidden = true; toast('Recap installed'); });
export const canInstall = () => !!installEvent;
export const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export async function installApp() {
  if (!installEvent) { toast(/iPhone|iPad/.test(navigator.userAgent) ? 'In Safari: tap Share → Add to Home Screen.' : 'Use the install icon in your browser\'s address bar.'); return; }
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  if (outcome === 'accepted') { installEvent = null; installBtn.hidden = true; }
}

function shell() {
  const sideFolders = h('div', { class: 'side-folders' });
  const syncDot = h('button', { class: 'sync-dot', title: 'Sync', 'aria-label': 'Sync now', onclick: () => syncNow() }, icon('sync', 14));
  const sidebar = h('nav', { class: 'sidebar', 'aria-label': 'Main' },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, h('span', {}), h('span', {}), h('span', {})), h('span', {}, 'Recap'), h('div', { class: 'spacer' }), syncDot),
    h('button', { class: 'btn primary block', onclick: () => newNote() }, icon('plus'), 'New note'),
    h('div', { class: 'nav' }, NAV.map(([href, ic, label]) => h('a', { href, class: 'nav-item', 'data-href': href }, icon(ic), label))),
    h('div', { class: 'side-label' }, h('span', {}, 'Folders'), h('button', { class: 'icon-btn tiny', 'aria-label': 'New folder', onclick: addFolder }, icon('plus', 14))),
    sideFolders,
    h('div', { class: 'spacer-v' }),
    installBtn,
    h('div', { class: 'side-foot muted small-text' }, h('kbd', {}, navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'), h('kbd', {}, 'K'), ' search  ', h('kbd', {}, navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'), h('kbd', {}, '.'), ' new note'));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' },
    h('a', { href: '#/', class: 'nav-item', 'data-href': '#/' }, icon('home', 22), h('span', {}, 'Notes')),
    h('a', { href: '#/ask', class: 'nav-item', 'data-href': '#/ask' }, icon('chat', 22), h('span', {}, 'Ask')),
    h('button', { class: 'fab', 'aria-label': 'New note', onclick: () => newNote() }, icon('plus', 26)),
    h('a', { href: '#/people', class: 'nav-item', 'data-href': '#/people' }, icon('people', 22), h('span', {}, 'People')),
    h('a', { href: '#/settings', class: 'nav-item', 'data-href': '#/settings' }, icon('gear', 22), h('span', {}, 'Settings')));
  const pill = h('a', { class: 'rec-pill', id: 'rec-pill', hidden: true });
  document.body.replaceChildren(h('div', { class: 'app' }, sidebar, h('main', { id: 'view', tabindex: '-1' })), tabbar, pill);

  async function drawFolders() {
    const fl = await folders.all();
    sideFolders.replaceChildren(...fl.map(f => h('a', { class: 'nav-item folder', href: `#/folder/${f.id}`, 'data-href': `#/folder/${f.id}`, oncontextmenu: e => { e.preventDefault(); folderMenu(f); } }, icon('folder', 16), h('span', { class: 'ellipsis' }, f.name), h('button', { class: 'icon-btn tiny hover-only', 'aria-label': `Folder options for ${f.name}`, onclick: e => { e.preventDefault(); folderMenu(f); } }, icon('more', 14)))));
    if (!fl.length) sideFolders.append(h('div', { class: 'muted small-text pad' }, 'Group notes by class, recruiting, VF…'));
    markActive();
  }
  async function addFolder() { const name = await prompt('New folder', 'Folder name'); if (name) { const f = await folders.create(name); navigate(`#/folder/${f.id}`); } }
  async function folderMenu(f) {
    const name = await prompt('Rename folder (clear the name to delete it)', 'Folder name', f.name);
    if (name === null) return;
    if (!name) { if (await confirmBox('Delete folder?', `Notes in "${f.name}" are kept, just un-filed.`)) { await folders.remove(f.id); navigate('#/'); } }
    else await folders.rename(f.id, name);
  }
  onChange(kind => { if (kind === 'folders') drawFolders(); });
  drawFolders();

  // Recording pill (visible when recording and you're on another screen).
  const drawPill = () => {
    const id = activeMeetingId(), st = recorderState();
    const onIt = location.hash === `#/m/${id}`;
    pill.hidden = !id || st === 'idle' || onIt;
    if (!pill.hidden) { pill.href = `#/m/${id}`; }
  };
  session.addEventListener('state', drawPill);
  session.addEventListener('level', e => { if (!pill.hidden) pill.replaceChildren(h('span', { class: 'rec-dot' + (recorderState() === 'paused' ? ' paused' : '') }), `Recording · ${fmtTime(e.detail.elapsed)}`); });
  window.addEventListener('hashchange', drawPill);

  syncEvents.addEventListener('status', e => {
    syncDot.className = 'sync-dot ' + e.detail.state;
    syncDot.title = e.detail.state === 'error' ? 'Sync error: ' + e.detail.message : e.detail.state === 'syncing' ? 'Syncing…' : 'Synced';
    if (e.detail.state === 'error' && !e.detail.quiet) toast('Sync: ' + e.detail.message, 'error');
  });
  syncDot.hidden = !syncConfigured();
  window.addEventListener('settings-changed', () => { syncDot.hidden = !syncConfigured(); });
}

function markActive() {
  const hash = location.hash || '#/';
  document.querySelectorAll('.nav-item').forEach(a => {
    const href = a.dataset.href;
    a.classList.toggle('active', href === '#/' ? (hash === '#/' || hash === '' || hash.startsWith('#/m/')) : hash.startsWith(href));
  });
}

async function route() {
  const hash = location.hash || '#/';
  const view = $('#view');
  try { current?.destroy?.(); } catch {}
  current = null;
  markActive();
  const [path, qs] = hash.slice(1).split('?');
  const params = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  let mod;
  if (!parts.length) { mod = await import('./views/home.js'); current = await mod.renderHome(view); }
  else if (parts[0] === 'm') { mod = await import('./views/meeting.js'); current = await mod.renderMeeting(view, parts[1]); }
  else if (parts[0] === 'folder') { mod = await import('./views/home.js'); current = await mod.renderHome(view, { folderId: parts[1] }); }
  else if (parts[0] === 'ask') { mod = await import('./views/ask.js'); current = await mod.renderAsk(view, { folderId: params.get('folder') }); }
  else if (parts[0] === 'people') { mod = await import('./views/people.js'); current = await mod.renderPeople(view, parts[1] ? decodeURIComponent(parts[1]) : null); }
  else if (parts[0] === 'templates') { mod = await import('./views/library.js'); current = await mod.renderLibrary(view); }
  else if (parts[0] === 'new') { history.replaceState(null, '', '#/'); await newNote(); return; }
  else if (parts[0] === 'settings') { mod = await import('./views/settings.js'); current = await mod.renderSettings(view); }
  else { location.hash = '#/'; }
}

// Re-render list screens when data changes elsewhere (sync, transcription).
let refreshTimer;
onChange(kind => {
  if (!['meetings', 'folders'].includes(kind) || !current?.refresh) return;
  clearTimeout(refreshTimer); refreshTimer = setTimeout(() => current?.refresh?.(), 300);
});

function shortcuts() {
  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (location.hash !== '#/' && location.hash !== '') { navigate('#/'); setTimeout(() => $('.search')?.focus(), 150); } else $('.search')?.focus(); }
    if (mod && e.key === '.') { e.preventDefault(); newNote(); }
  });
}

async function boot() {
  applyTheme();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  await seedDefaults();
  shell();
  shortcuts();
  window.addEventListener('hashchange', route);
  await route();
  kick();             // resume any transcription left over from last time
  startAutoSync();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (!getSettings().geminiKey && !localStorage.getItem('recap.welcomed')) {
    localStorage.setItem('recap.welcomed', '1');
    const { modal } = await import('./ui.js');
    const go = await modal('Welcome to Recap', h('div', { class: 'stack' },
      h('p', {}, 'Recap records your meetings without a bot, transcribes them, and turns your rough notes into clean ones.'),
      h('ol', { class: 'steps' },
        h('li', {}, 'Get a free Gemini API key from Google AI Studio and paste it in Settings.'),
        h('li', {}, 'Optional: add a GitHub token to sync your laptop and phone.'),
        h('li', {}, 'Hit New note → Start recording.'))),
      [{ label: 'Later', value: null }, { label: 'Open Settings', primary: true, value: 'go' }]);
    if (go === 'go') navigate('#/settings');
  }
}
boot();
