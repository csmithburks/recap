import { h, icon, relDay, initials, debounce } from '../ui.js';
import { people, companyOf } from '../store.js';
import { navigate } from '../app.js';

export async function renderPeople(root, key = null) {
  const all = await people();
  if (key) {
    const p = all.find(x => x.key === key);
    if (!p) { root.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'empty' }, h('h3', {}, 'Person not found'), h('a', { class: 'btn', href: '#/people' }, 'All people')))); return {}; }
    const co = companyOf(p.email);
    root.replaceChildren(h('div', { class: 'page' },
      h('div', { class: 'page-head' }, h('a', { class: 'icon-btn', href: '#/people', 'aria-label': 'Back' }, icon('back'))),
      h('div', { class: 'person-head' }, h('span', { class: 'avatar lg' }, initials(p.name)),
        h('div', {}, h('h1', {}, p.name), h('div', { class: 'muted' }, [p.email, co].filter(Boolean).join(' · ')))),
      h('div', { class: 'head-actions' }, h('button', { class: 'btn small', onclick: () => navigate(`#/ask`, { seed: `What have I discussed with ${p.name}? Summarize our meetings and any open follow-ups.` }) }, icon('chat', 16), `Ask about ${p.name.split(' ')[0]}`),
        p.email ? h('a', { class: 'btn small ghost', href: `mailto:${p.email}` }, 'Email') : null),
      h('div', { class: 'group-label' }, `${p.meetings.length} meeting${p.meetings.length === 1 ? '' : 's'}`),
      h('div', { class: 'list' }, p.meetings.map(m => h('a', { class: 'row', href: `#/m/${m.id}` }, h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, m.title || 'Untitled note')), h('span', { class: 'muted' }, relDay(m.startedAt || m.createdAt)))))));
    return {};
  }
  const list = h('div', { class: 'list' });
  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Search people or companies…', 'aria-label': 'Search people' });
  const draw = () => {
    const q = search.value.toLowerCase();
    const shown = all.filter(p => !q || (p.name + ' ' + p.email + ' ' + companyOf(p.email)).toLowerCase().includes(q));
    list.replaceChildren(...shown.map(p => h('a', { class: 'row', href: `#/people/${encodeURIComponent(p.key)}` },
      h('span', { class: 'avatar' }, initials(p.name)),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, p.name), h('div', { class: 'row-sub' }, [companyOf(p.email), p.email].filter(Boolean).join(' · '))),
      h('span', { class: 'muted' }, `${p.meetings.length} · last ${relDay(p.meetings[0].startedAt || p.meetings[0].createdAt).toLowerCase()}`))));
    if (!shown.length) list.append(h('div', { class: 'empty small' }, h('p', {}, all.length ? 'No matches.' : 'People you add to notes (or who come from your calendar) show up here.')));
  };
  search.addEventListener('input', debounce(draw, 120));
  root.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'page-head' }, h('h1', {}, 'People')), search, list));
  draw();
  return {};
}
