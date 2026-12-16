// Sync between your laptop and phone through a private GitHub Gist you own.
// Each device merges record-by-record (newest edit wins); deletions sync too. Audio never syncs.
import { db } from './db.js';
import { SYNCED, emit, onChange } from './store.js';
import { getSettings, setSettings } from './settings.js';
import { debounce } from './ui.js';

const API = 'https://api.github.com';
const DESC = 'Recap sync data (private — managed by the Recap app)';
export const syncEvents = new EventTarget();
let busy = false, again = false, suppress = false;

const headers = () => ({ Authorization: `Bearer ${getSettings().gistToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
async function gh(path, opts = {}) {
  const res = await fetch(API + path, { ...opts, headers: { ...headers(), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  if (!res.ok) {
    let msg = `GitHub ${res.status}`;
    try { msg = (await res.json()).message || msg; } catch {}
    if (res.status === 401) msg = 'GitHub token is invalid or expired.';
    if (res.status === 404) msg = 'Sync gist not found (or token lacks the "gist" permission).';
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

const fileFor = (store, rec) => store === 'meetings' ? `recap-meetings-${new Date(rec.createdAt || rec.updatedAt || 0).toISOString().slice(0, 7)}.json` : 'recap-library.json';

async function findOrCreateGist() {
  const s = getSettings();
  if (s.gistId) return s.gistId;
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    const hit = list.find(g => g.description === DESC);
    if (hit) { setSettings({ gistId: hit.id }); return hit.id; }
    if (list.length < 100) break;
  }
  const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: DESC, public: false, files: { 'recap-readme.md': { content: 'This private gist holds data for your Recap app. Edit it only through the app.' } } }) });
  setSettings({ gistId: g.id });
  return g.id;
}

async function readFile(f) {
  if (!f.truncated && f.content != null) return f.content;
  const res = await fetch(f.raw_url, { headers: { Authorization: headers().Authorization } });
  if (!res.ok) throw new Error('Could not read a large sync file.');
  return res.text();
}

export function syncConfigured() { return !!getSettings().gistToken; }

export async function syncNow({ quiet = false } = {}) {
  if (!syncConfigured()) return;
  if (busy) { again = true; return; }
  busy = true;
  syncEvents.dispatchEvent(new CustomEvent('status', { detail: { state: 'syncing' } }));
  try {
    const id = await findOrCreateGist();
    const gist = await gh(`/gists/${id}`);
    // 1) Pull: merge remote records into local (newest updatedAt wins).
    const remote = {}; // store -> Map(id -> rec)
    SYNCED.forEach(s => (remote[s] = new Map()));
    const remoteFiles = {};
    for (const [name, f] of Object.entries(gist.files || {})) {
      if (!/^recap-(meetings-\d{4}-\d{2}|library)\.json$/.test(name)) continue;
      const text = await readFile(f);
      remoteFiles[name] = text;
      try {
        const data = JSON.parse(text);
        for (const s of SYNCED) for (const r of data[s] || []) remote[s].set(r.id, r);
      } catch { console.warn('bad sync file', name); }
    }
    let pulled = 0;
    suppress = true;
    for (const s of SYNCED) {
      const local = new Map((await db.all(s)).map(r => [r.id, r]));
      const winners = [];
      for (const [rid, r] of remote[s]) { const l = local.get(rid); if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)) winners.push(r); }
      if (winners.length) { await db.putMany(s, winners); pulled += winners.length; emit(s); }
    }
    suppress = false;
    // 2) Push: rebuild each file from the merged local data; upload only files that changed.
    const files = {};
    for (const s of SYNCED) {
      for (const r of await db.all(s)) {
        if (s !== 'meetings' && r.builtIn && !r.updatedAt) continue; // untouched built-ins
        const name = fileFor(s, r);
        files[name] = files[name] || {};
        (files[name][s] = files[name][s] || []).push(r);
      }
    }
    const changed = {};
    for (const [name, data] of Object.entries(files)) {
      for (const s of Object.keys(data)) data[s].sort((a, b) => (a.id < b.id ? -1 : 1));
      const text = JSON.stringify({ app: 'recap', v: 1, ...data });
      if (remoteFiles[name] !== text) changed[name] = { content: text };
    }
    if (Object.keys(changed).length) await gh(`/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files: changed }) });
    setSettings({ lastSync: Date.now() });
    syncEvents.dispatchEvent(new CustomEvent('status', { detail: { state: 'ok', pulled, pushed: Object.keys(changed).length } }));
  } catch (e) {
    suppress = false;
    console.warn('sync failed', e);
    syncEvents.dispatchEvent(new CustomEvent('status', { detail: { state: 'error', message: e.message, quiet } }));
  } finally {
    busy = false;
    if (again) { again = false; setTimeout(() => syncNow({ quiet: true }), 500); }
  }
}

const auto = debounce(() => { if (getSettings().autoSync && navigator.onLine) syncNow({ quiet: true }); }, 6000);
export function startAutoSync() {
  onChange(kind => { if (!suppress && SYNCED.includes(kind)) auto(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && getSettings().autoSync) syncNow({ quiet: true }); });
  window.addEventListener('online', () => getSettings().autoSync && syncNow({ quiet: true }));
  if (getSettings().autoSync) setTimeout(() => syncNow({ quiet: true }), 1500);
}
