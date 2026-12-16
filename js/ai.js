// All AI prompts in one place: enhanced notes, recipes, meeting chat, ask-across-meetings, titles.
import { stream, generate, userText } from './gemini.js';
import { meetings as M, searchScore } from './store.js';
import { getSettings } from './settings.js';

export const fmtTime = sec => { sec = Math.max(0, Math.floor(sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
export const transcriptForPrompt = (m, max = 400000) => {
  const t = (m.transcript || []).map(s => `[${fmtTime(s.t)}] ${s.speaker}: ${s.text}`).join('\n');
  return t.length > max ? t.slice(0, max * 0.3) + '\n…[middle of transcript omitted for length]…\n' + t.slice(-max * 0.7) : t;
};
const when = m => new Date(m.startedAt || m.createdAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const who = m => (m.attendees || []).map(a => a.name + (a.email ? ` <${a.email}>` : '')).join(', ');

function meetingContext(m, { transcriptMax = 400000 } = {}) {
  return [
    `MEETING: ${m.title || 'Untitled'}`,
    `WHEN: ${when(m)}${m.durationSec ? ` (${Math.round(m.durationSec / 60)} min)` : ''}`,
    m.attendees?.length ? `ATTENDEES: ${who(m)}` : '',
    m.myNotes?.trim() ? `THE USER'S OWN NOTES:\n${m.myNotes.trim()}` : '',
    m.enhanced?.trim() ? `ENHANCED NOTES:\n${m.enhanced.trim()}` : '',
    m.transcript?.length ? `TRANSCRIPT:\n${transcriptForPrompt(m, transcriptMax)}` : '',
  ].filter(Boolean).join('\n\n');
}

const me = () => getSettings().myName ? `The user is ${getSettings().myName}. ` : '';

export async function enhanceNotes(m, template, { onText, signal } = {}) {
  const system = `${me()}You turn a person's rough meeting notes plus the meeting transcript into clean, skimmable notes they can rely on later.
Rules:
- The user's own notes are the backbone: keep every point they wrote (fix typos, expand shorthand), and use the transcript to add context, specifics, numbers, names, and anything important they missed.
- Be faithful. Never invent facts, numbers, owners, or dates. If something is unclear in the transcript, say so briefly.
- Write in tight bullet points under short headings. Bold key names, numbers, and decisions sparingly. No filler or meta commentary ("In this meeting…").
- Use "- [ ] " checkboxes for action items, with the owner first ("Me" for the user).
- Output Markdown only. The FIRST line must be "TITLE: <a specific 3–8 word title>" then a blank line, then the notes.`;
  const tpl = template ? `TEMPLATE — ${template.name}: ${template.instructions}\nUse these sections when relevant (skip empty ones, add others if needed): ${(template.sections || []).join(' · ')}` : '';
  const prompt = `${tpl}\n\n${meetingContext(m)}\n\nWrite the enhanced notes now.`;
  const text = await stream({ system, contents: userText(prompt), temperature: 0.3, onText: t => onText?.(splitTitle(t).body, splitTitle(t).title), signal });
  return splitTitle(text);
}
export function splitTitle(text) {
  const m = /^\s*TITLE:\s*(.+)\n?/.exec(text);
  return m ? { title: m[1].trim().replace(/^["#*]+|["*]+$/g, ''), body: text.slice(m[0].length).replace(/^\s*\n/, '') } : { title: '', body: text };
}

export function runRecipe(m, recipe, { onText, signal } = {}) {
  const system = `${me()}You help a person get value out of their meeting notes. Be specific to this meeting, faithful to what was said, and concise. Output Markdown.`;
  return stream({ system, contents: userText(`${meetingContext(m)}\n\nTASK: ${recipe.prompt}`), onText, signal });
}

export function chatAboutMeeting(m, history, { onText, signal } = {}) {
  const system = `${me()}You answer questions about one meeting using its notes and transcript. Quote or cite timestamps like [12:34] when useful. If the answer isn't in the meeting, say so, then help as best you can. Output Markdown, concise.\n\n${meetingContext(m)}`;
  const contents = history.map(h => ({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text }] }));
  return stream({ system, contents, onText, signal });
}

// Ask across all meetings: rank meetings by relevance, pack the best ones into context.
export async function chatAcrossMeetings(history, { onText, signal, folderId = null } = {}) {
  const question = history.filter(h => h.role === 'user').slice(-1)[0]?.text || '';
  let all = await M.all();
  if (folderId) all = all.filter(m => m.folderId === folderId);
  const words = question.toLowerCase().replace(/[^\p{L}\p{N}\s@.]/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
  const scored = all.map(m => ({ m, s: words.reduce((acc, w) => acc + searchScore(m, w), 0) }));
  scored.sort((a, b) => b.s - a.s || (b.m.startedAt || b.m.createdAt) - (a.m.startedAt || a.m.createdAt));
  const picked = []; let budget = 300000;
  // Most relevant first, then fill with the most recent so time-based questions ("this week") work.
  const order = [...scored.filter(x => x.s > 0), ...scored.filter(x => x.s === 0)];
  for (const { m } of order) {
    const ctx = meetingContext(m, { transcriptMax: m.enhanced ? 6000 : 20000 });
    if (ctx.length > budget) continue;
    picked.push(ctx); budget -= ctx.length;
    if (picked.length >= 40) break;
  }
  const system = `${me()}You are a research assistant over the user's personal meeting notes. Today is ${new Date().toDateString()}. Answer using ONLY the meetings below; when you use one, cite it inline like (Meeting title, Mon D). If the notes don't contain the answer, say so plainly. Output Markdown.\n\n${picked.join('\n\n=====\n\n') || '(No meetings yet.)'}`;
  const contents = history.map(h => ({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text }] }));
  return stream({ system, contents, onText, signal });
}

const STOP = new Set('the and for with what who when where why how did does was were are about from that this have has had any all into our out you your my me i we they them their there then than which would could should will can its it\'s on in at of to a an is be by or as if not do'.split(' '));

export async function quickTitle(m) {
  const txt = (m.myNotes || '') + '\n' + transcriptForPrompt(m, 8000);
  if (txt.trim().length < 40) return '';
  const out = await generate({ contents: userText(`Give a specific 3–7 word title for this meeting. Reply with the title only.\n\n${txt}`), temperature: 0.2 });
  return out.trim().replace(/^["'#*\s]+|["'*\s.]+$/g, '').slice(0, 80);
}
