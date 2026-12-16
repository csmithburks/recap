import { h, icon, relDay, timeOf, debounce, initials } from '../ui.js';
import { meetings, folders, searchScore, transcriptText } from '../store.js';
import { upcomingEvents, calendarConnected, connectCalendar } from '../calendar.js';
import { navigate, newNote } from '../app.js';
import { activeMeetingId } from '../session.js';

let query = '';

function snippet(m, q) {
  const src = [m.enhanced, m.myNotes, transcriptText(m)].find(t => t && (!q || t.toLowerCase().includes(q.toLowerCase().split(/\s+/)[0])));
  if (!src) return '';
  const clean = src.replace(/^TITLE:.*$/m, '').replace(/[#*_>`\-\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) return clean.slice(0, 140);
  const i = clean.toLowerCase().indexOf(q.toLowerCase().split(/\s+/)[0]);
  return (i > 40 ? '…' : '') + clean.slice(Math.max(0, i - 40), i + 110);
}

function meetingRow(m, folderMap) {
  const live = activeMeetingId() === m.id;
  return h('a', { class: 'row', href: `#/m/${m.id}` },
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title' }, live ? h('span', { class: 'rec-dot', title: 'Recording' }) : null, m.title || 'Untitled note'),
      h('div', { class: 'row-sub' }, snippet(m, query))),
    h('div', { class: 'row-meta' },
      m.folderId && folderMap[m.folderId] ? h('span', { class: 'chip small' }, folderMap[m.folderId]) : null,
      h('div', { class: 'avatars' }, (m.attendees || []).slice(0, 3).map(a => h('span', { class: 'avatar', title: a.name }, initials(a.name)))),
      h('span', { class: 'muted' }, timeOf(m.startedAt || m.createdAt))));
}

export async function renderHome(root, { folderId = null } = {}) {
  const fl = await folders.all();
  const folderMap = Object.fromEntries(fl.map(f => [f.id, f.name]));
  const folder = folderId ? fl.find(f => f.id === folderId) : null;

  const list = h('div', { class: 'list' });
  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Search notes, people, transcripts…', value: query, 'aria-label': 'Search' });
  const upcoming = h('div', { class: 'upcoming' });

  async function draw() {
    let all = await meetings.all();
    if (folderId) all = all.filter(m => m.folderId === folderId);
    list.replaceChildren();
    if (query.trim()) {
      const hits = all.map(m => ({ m, s: searchScore(m, query) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
      list.append(h('div', { class: 'group-label' }, `${hits.length} result${hits.length === 1 ? '' : 's'}`));
      hits.forEach(x => list.append(meetingRow(x.m, folderMap)));
      return;
    }
    if (!all.length) {
      list.append(h('div', { class: 'empty' },
        h('div', { class: 'empty-art' }, icon('mic', 34)),
        h('h3', {}, folder ? 'No notes in this folder yet' : 'Your meetings, written up for you'),
        h('p', {}, 'Start a note, hit record, and jot whatever you like. When you stop, Recap turns the transcript and your notes into clean meeting notes.'),
        h('button', { class: 'btn primary', onclick: () => newNote({ folderId }) }, icon('plus'), 'New note')));
      return;
    }
    let last = '';
    for (const m of all) {
      const label = relDay(m.startedAt || m.createdAt);
      if (label !== last) { list.append(h('div', { class: 'group-label' }, label)); last = label; }
      list.append(meetingRow(m, folderMap));
    }
  }

  async function drawUpcoming() {
    upcoming.replaceChildren();
    if (folderId || !calendarConnected()) return;
    try {
      const ev = await upcomingEvents();
      if (ev?.needsAuth) {
        upcoming.append(h('div', { class: 'card soft' }, h('span', {}, 'Reconnect Google Calendar to see upcoming meetings.'), h('button', { class: 'btn small', onclick: async () => { await connectCalendar(); drawUpcoming(); } }, 'Reconnect')));
        return;
      }
      const existing = new Map((await meetings.all()).filter(m => m.calendarEventId).map(m => [m.calendarEventId, m]));
      const soon = ev.filter(e => e.end > Date.now()).slice(0, 5);
      if (!soon.length) return;
      upcoming.append(h('div', { class: 'group-label' }, 'Coming up'),
        ...soon.map(e => {
          const note = existing.get(e.id);
          const now = e.start <= Date.now() + 5 * 6e4;
          return h('div', { class: 'event' + (now ? ' now' : '') },
            h('div', { class: 'event-time' }, h('div', {}, relDay(e.start) === 'Today' ? timeOf(e.start) : relDay(e.start)), h('div', { class: 'muted' }, relDay(e.start) === 'Today' ? `${Math.round((e.end - e.start) / 6e4)} min` : timeOf(e.start))),
            h('div', { class: 'event-main' }, h('div', { class: 'row-title' }, e.title), h('div', { class: 'row-sub' }, e.attendees.map(a => a.name).join(', ') || 'Just you')),
            e.link ? h('a', { class: 'btn small ghost', href: e.link, target: '_blank', rel: 'noopener' }, 'Join') : null,
            note ? h('a', { class: 'btn small', href: `#/m/${note.id}` }, 'Open note')
              : h('button', { class: 'btn small' + (now ? ' primary' : ''), onclick: () => newNote({ title: e.title, attendees: e.attendees, calendarEventId: e.id, plannedStart: e.start }) }, now ? 'Start notes' : 'Prep notes'));
        }));
    } catch (e) { console.warn(e); }
  }

  search.addEventListener('input', debounce(() => { query = search.value; draw(); }, 150));
  const head = h('div', { class: 'page-head' },
    h('h1', {}, folder ? folder.name : 'Notes'),
    h('div', { class: 'head-actions' },
      folder ? h('a', { class: 'btn ghost small', href: `#/ask?folder=${folder.id}` }, icon('chat', 16), 'Ask this folder') : null,
      h('button', { class: 'btn primary', onclick: () => newNote({ folderId }) }, icon('plus'), h('span', { class: 'hide-sm' }, 'New note'))));
  root.replaceChildren(h('div', { class: 'page' }, head, search, upcoming, list));
  await draw();
  drawUpcoming();
  return { refresh: draw };
}
