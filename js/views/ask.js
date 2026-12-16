import { h, icon, toast } from '../ui.js';
import { folders } from '../store.js';
import { renderMarkdown } from '../markdown.js';
import { chatAcrossMeetings } from '../ai.js';
import { getSettings } from '../settings.js';

// Chat across every meeting (or one folder). History is kept for this browser session only.
const threads = {};
export async function renderAsk(root, { folderId = null } = {}) {
  const key = folderId || 'all';
  const history = threads[key] = threads[key] || [];
  const fl = await folders.all();
  const folder = fl.find(f => f.id === folderId);
  let busy = null;

  const log = h('div', { class: 'chat-log big' });
  const input = h('textarea', { class: 'chat-input', rows: 1, placeholder: folder ? `Ask about notes in ${folder.name}…` : 'Ask anything about your meetings…', 'aria-label': 'Question' });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  const scope = h('select', { class: 'select small', 'aria-label': 'Scope' }, h('option', { value: '' }, 'All notes'), fl.map(f => h('option', { value: f.id, selected: f.id === folderId }, f.name)));
  scope.addEventListener('change', () => { location.hash = scope.value ? `#/ask?folder=${scope.value}` : '#/ask'; });

  const ideas = ['What did I do this week?', 'What action items are still open?', 'Who have I met about defense tech, and what did they suggest?', 'Summarize everything discussed about recruiting', 'Draft a weekly update from my meetings'];
  function draw() {
    log.replaceChildren(...history.map(c => h('div', { class: 'msg ' + c.role }, c.role === 'user' ? h('div', { class: 'bubble' }, c.text) : h('div', { class: 'bubble md', html: renderMarkdown(c.text) }))));
    if (!history.length) log.append(h('div', { class: 'ask-empty' }, h('div', { class: 'empty-art' }, icon('chat', 30)), h('h3', {}, 'Ask across your meetings'), h('div', { class: 'suggest' }, ideas.map(q => h('button', { class: 'chip', onclick: () => send(q) }, q)))));
    log.scrollTop = log.scrollHeight;
  }
  async function send(q) {
    const text = (q || input.value).trim();
    if (!text || busy) return;
    if (!getSettings().geminiKey) { toast('Add your Gemini API key in Settings.', 'error'); return; }
    input.value = '';
    history.push({ role: 'user', text }); draw();
    const bubble = h('div', { class: 'bubble md' }, h('span', { class: 'spinner' }), ' Reading your notes…');
    log.append(h('div', { class: 'msg model' }, bubble));
    busy = new AbortController();
    try {
      const answer = await chatAcrossMeetings(history, { folderId, signal: busy.signal, onText: t => { bubble.innerHTML = renderMarkdown(t); log.scrollTop = log.scrollHeight; } });
      history.push({ role: 'model', text: answer });
    } catch (e) { history.pop(); toast(e.message, 'error'); }
    finally { busy = null; draw(); }
  }
  root.replaceChildren(h('div', { class: 'page ask' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Ask'), h('div', { class: 'head-actions' }, scope, h('button', { class: 'btn small ghost', onclick: () => { history.length = 0; draw(); } }, 'New chat'))),
    log, h('div', { class: 'chat-box' }, input, h('button', { class: 'icon-btn send', 'aria-label': 'Send', onclick: () => send() }, icon('send', 18)))));
  draw();
  const { takeSeed } = await import('../app.js');
  const seeded = takeSeed();
  if (seeded) send(seeded);
  return {};
}
