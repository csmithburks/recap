// App data layer: meetings, folders, templates, recipes. Every record carries updatedAt
// and soft-deletes with `deleted: true` so sync can merge devices safely.
import { db } from './db.js';
import { BUILTIN_TEMPLATES, BUILTIN_RECIPES } from './templates.js';

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const now = () => Date.now();

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(kind, id) { listeners.forEach(fn => { try { fn(kind, id); } catch (e) { console.error(e); } }); }

const SYNCED = ['meetings', 'folders', 'templates', 'recipes'];

async function save(store, rec, { silent = false, touch = true } = {}) {
  if (touch) rec.updatedAt = now();
  await db.put(store, rec);
  if (!silent) emit(store, rec.id);
  return rec;
}
async function live(store) { return (await db.all(store)).filter(r => !r.deleted); }

// ---------- meetings ----------
export function newMeeting(partial = {}) {
  return {
    id: uid(), title: '', createdAt: now(), updatedAt: now(),
    startedAt: null, endedAt: null, durationSec: 0,
    folderId: null, templateId: null, attendees: [], calendarEventId: null,
    myNotes: '', enhanced: '', enhancedAt: null, transcript: [], chat: [], recipeResults: [],
    ...partial,
  };
}
export const meetings = {
  all: async () => (await live('meetings')).sort((a, b) => (b.startedAt || b.createdAt) - (a.startedAt || a.createdAt)),
  get: id => db.get('meetings', id),
  create: async (partial) => save('meetings', newMeeting(partial)),
  save: (m, opts) => save('meetings', m, opts),
  update: async (id, patch, opts) => { const m = await db.get('meetings', id); if (!m) return null; Object.assign(m, patch); return save('meetings', m, opts); },
  remove: async id => { const m = await db.get('meetings', id); if (!m) return; await save('meetings', { id, deleted: true, createdAt: m.createdAt }); },
};

// ---------- folders ----------
export const folders = {
  all: async () => (await live('folders')).sort((a, b) => a.name.localeCompare(b.name)),
  create: name => save('folders', { id: uid(), name, createdAt: now() }),
  rename: async (id, name) => { const f = await db.get('folders', id); f.name = name; return save('folders', f); },
  remove: async id => {
    await save('folders', { id, deleted: true });
    for (const m of await meetings.all()) if (m.folderId === id) { m.folderId = null; await save('meetings', m, { silent: true }); }
    emit('meetings');
  },
};

// ---------- templates & recipes (built-ins are seeded once and can be edited) ----------
async function seed(store, items) {
  const existing = await db.all(store);
  const have = new Set(existing.map(r => r.id));
  const missing = items.filter(i => !have.has(i.id)).map(i => ({ ...i, builtIn: true, updatedAt: 0 }));
  if (missing.length) await db.putMany(store, missing);
}
export async function seedDefaults() {
  await seed('templates', BUILTIN_TEMPLATES);
  await seed('recipes', BUILTIN_RECIPES);
}
export const templates = {
  all: () => live('templates'),
  get: id => db.get('templates', id),
  save: t => save('templates', { id: t.id || uid(), ...t }),
  remove: id => save('templates', { id, deleted: true }),
};
export const recipes = {
  all: () => live('recipes'),
  get: id => db.get('recipes', id),
  save: r => save('recipes', { id: r.id || uid(), ...r }),
  remove: id => save('recipes', { id, deleted: true }),
};

// ---------- audio chunks (device-only) ----------
export const chunks = {
  forMeeting: id => db.byIndex('chunks', 'meetingId', id),
  put: c => db.put('chunks', c),
  remove: id => db.del('chunks', id),
  pending: async () => (await db.all('chunks')).filter(c => c.status !== 'done'),
};

// ---------- people (derived from attendees) ----------
export async function people() {
  const map = new Map();
  for (const m of await meetings.all()) {
    for (const a of m.attendees || []) {
      const key = (a.email || a.name || '').toLowerCase();
      if (!key) continue;
      const p = map.get(key) || { key, name: a.name || a.email, email: a.email || '', meetings: [] };
      if (a.name && (!p.name || p.name === p.email)) p.name = a.name;
      p.meetings.push(m);
      map.set(key, p);
    }
  }
  return [...map.values()].sort((a, b) => b.meetings.length - a.meetings.length || a.name.localeCompare(b.name));
}
export function companyOf(email) {
  const d = (email || '').split('@')[1];
  if (!d) return '';
  const generic = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com'];
  if (generic.includes(d)) return '';
  const parts = d.split('.');
  const core = parts.length > 2 && ['upenn', 'harvard', 'mit'].includes(parts[parts.length - 2]) ? parts[parts.length - 2] : parts[parts.length - 2] || d;
  return core.charAt(0).toUpperCase() + core.slice(1);
}

// ---------- search ----------
export function transcriptText(m) { return (m.transcript || []).map(s => `${s.speaker ? s.speaker + ': ' : ''}${s.text}`).join('\n'); }
export function searchScore(m, q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return 1;
  const fields = [[m.title || '', 6], [(m.attendees || []).map(a => a.name + ' ' + a.email).join(' '), 4], [m.enhanced || '', 2], [m.myNotes || '', 2], [transcriptText(m), 1]];
  let score = 0;
  for (const t of terms) {
    let hit = 0;
    for (const [text, w] of fields) { const lc = text.toLowerCase(); let i = lc.indexOf(t), n = 0; while (i >= 0 && n < 20) { n++; i = lc.indexOf(t, i + t.length); } hit += Math.min(n, 5) * w; }
    if (!hit) return 0; // every term must match somewhere
    score += hit;
  }
  return score;
}

// ---------- backup ----------
export async function exportAll() {
  const out = { app: 'recap', version: 1, exportedAt: new Date().toISOString() };
  for (const s of SYNCED) out[s] = await db.all(s);
  return out;
}
export async function importAll(data, { merge = true } = {}) {
  if (data.app !== 'recap') throw new Error('Not a Recap backup file.');
  let n = 0;
  for (const s of SYNCED) {
    const incoming = data[s] || [];
    if (!merge) await db.clear(s);
    const existing = new Map((await db.all(s)).map(r => [r.id, r]));
    const winners = incoming.filter(r => !existing.has(r.id) || (r.updatedAt || 0) > (existing.get(r.id).updatedAt || 0));
    if (winners.length) { await db.putMany(s, winners); n += winners.length; }
  }
  emit('meetings'); emit('folders'); emit('templates'); emit('recipes');
  return n;
}
export { SYNCED, emit };
