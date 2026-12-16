// Durable transcription queue: audio chunks are saved to IndexedDB first, then sent to Gemini one at a
// time. If you're offline or hit a rate limit, chunks wait and are retried — nothing is lost.
import { chunks, meetings, uid } from './store.js';
import { generate, blobToBase64, audioModel, GeminiError } from './gemini.js';
import { getSettings } from './settings.js';

const status = new EventTarget();
export const transcriberStatus = status;
let running = false;
let wakeTimer = null;
let current = { state: 'idle', message: '' };

function setStatus(state, message = '', extra = {}) {
  current = { state, message, ...extra };
  status.dispatchEvent(new CustomEvent('status', { detail: current }));
}
export const getTranscriberStatus = () => current;

export async function enqueue(meetingId, chunk) {
  const rec = { id: uid(), meetingId, startSec: chunk.startSec, durationSec: chunk.durationSec, activity: chunk.activity || [], silent: !!chunk.silent, blob: chunk.wav, status: 'pending', tries: 0, createdAt: Date.now() };
  await chunks.put(rec);
  kick();
  return rec;
}

export function kick() { if (!running) run(); }

function fmt(sec) { const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return `${m}:${String(s).padStart(2, '0')}`; }

function activitySummary(activity) {
  if (!activity.length || !activity.includes('them')) return '';
  const spans = []; let cur = null;
  activity.forEach((a, i) => {
    if (!a) { cur = null; return; }
    if (cur && cur.who === a && cur.end === i) cur.end = i + 1; else { cur = { who: a, start: i, end: i + 1 }; spans.push(cur); }
  });
  return spans.filter(s => s.end - s.start >= 1).map(s => `${s.start}-${s.end}s: ${s.who === 'me' ? 'MIC (the user)' : 'COMPUTER AUDIO (other participants)'}`).join('; ');
}

const SCHEMA = {
  type: 'ARRAY',
  items: { type: 'OBJECT', properties: { t: { type: 'NUMBER' }, speaker: { type: 'STRING' }, text: { type: 'STRING' } }, required: ['t', 'speaker', 'text'] },
};

async function transcribe(chunk, meeting) {
  const s = getSettings();
  const prev = (meeting.transcript || []).slice(-6).map(x => `${x.speaker}: ${x.text}`).join('\n');
  const known = [...new Set((meeting.transcript || []).map(x => x.speaker))].filter(Boolean);
  const act = activitySummary(chunk.activity);
  const attendees = (meeting.attendees || []).map(a => a.name).filter(Boolean);
  const prompt = [
    'Transcribe this meeting audio verbatim (light clean-up of filler words like "um" is fine).',
    'Return a JSON array of utterances: {"t": seconds from the start of THIS clip, "speaker": label, "text": what was said}. Start a new item whenever the speaker changes or after ~2 sentences.',
    act ? `Audio-source timeline for this clip (use it to tell the user apart from others): ${act}. Label speech from the MIC as "Me". Label other voices "Them", or by name if a name is clearly established.` :
      `Label speakers consistently ("Speaker 1", "Speaker 2", …), or by name if a name is clearly established.${s.myName ? ` The person recording is ${s.myName}; label them "Me" if you can tell which voice is theirs.` : ''}`,
    known.length ? `Speaker labels already used in this meeting (reuse them for the same voices): ${known.join(', ')}.` : '',
    attendees.length ? `Meeting attendees: ${attendees.join(', ')}.` : '',
    s.language && s.language !== 'auto' ? `The conversation is mainly in ${s.language}. Transcribe in the spoken language.` : 'Transcribe in the language spoken.',
    prev ? `For context, the end of the transcript so far:\n${prev}` : '',
    'If the clip has no speech, return [].',
  ].filter(Boolean).join('\n');
  const data = await blobToBase64(chunk.blob);
  const out = await generate({
    model: audioModel(), json: true, schema: SCHEMA, temperature: 0,
    contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'audio/wav', data } }, { text: prompt }] }],
  });
  const arr = Array.isArray(out) ? out : (out.utterances || out.segments || []);
  return arr.filter(x => x && x.text && String(x.text).trim()).map(x => ({
    t: Math.round((chunk.startSec + Math.max(0, Math.min(Number(x.t) || 0, chunk.durationSec))) * 10) / 10,
    speaker: String(x.speaker || '').trim() || 'Speaker',
    text: String(x.text).trim(),
  }));
}

async function run() {
  running = true;
  clearTimeout(wakeTimer);
  try {
    for (;;) {
      const pending = (await chunks.pending()).filter(c => c.status !== 'error').sort((a, b) => a.createdAt - b.createdAt || a.startSec - b.startSec);
      if (!pending.length) { setStatus('idle'); break; }
      if (!navigator.onLine) { setStatus('offline', `Offline — ${pending.length} audio clip(s) will be transcribed when you reconnect.`, { pending: pending.length }); window.addEventListener('online', kick, { once: true }); break; }
      const c = pending[0];
      const m = await meetings.get(c.meetingId);
      if (!m || m.deleted) { await chunks.remove(c.id); continue; }
      setStatus('working', `Transcribing ${fmt(c.startSec)}–${fmt(c.startSec + c.durationSec)}…`, { pending: pending.length, meetingId: c.meetingId });
      try {
        const segs = c.silent ? [] : await transcribe(c, m);
        const fresh = await meetings.get(c.meetingId);
        const end = c.startSec + c.durationSec;
        const merged = (fresh.transcript || []).concat(segs).sort((a, b) => a.t - b.t);
        await meetings.update(c.meetingId, { transcript: merged, transcribedUntil: Math.max(fresh.transcribedUntil || 0, end) });
        status.dispatchEvent(new CustomEvent('segments', { detail: { meetingId: c.meetingId, until: end, segments: segs } }));
        if (getSettings().keepAudio) await chunks.put({ ...c, status: 'done' }); else await chunks.remove(c.id);
      } catch (e) {
        console.warn('transcribe failed', e);
        const tries = (c.tries || 0) + 1;
        const rate = e instanceof GeminiError && e.status === 429;
        const fatal = e instanceof GeminiError && [400, 401, 403, 404].includes(e.status);
        if (fatal || tries >= 8) {
          await chunks.put({ ...c, status: 'error', tries, error: e.message });
          setStatus('error', e.message, { meetingId: c.meetingId });
          continue;
        }
        await chunks.put({ ...c, tries });
        const wait = rate ? Math.max(5, e.retryAfter || 30) : Math.min(60, 2 ** tries);
        setStatus('waiting', rate ? `Rate limited by Gemini — retrying in ${Math.round(wait)}s.` : `Couldn't reach Gemini — retrying in ${Math.round(wait)}s.`, { pending: pending.length });
        running = false;
        wakeTimer = setTimeout(kick, wait * 1000);
        return;
      }
    }
  } finally { running = false; }
}

export async function retryFailed(meetingId) {
  const list = await chunks.forMeeting(meetingId);
  for (const c of list) if (c.status === 'error') await chunks.put({ ...c, status: 'pending', tries: 0, error: null });
  kick();
}
export async function pendingFor(meetingId) {
  const list = await chunks.forMeeting(meetingId);
  return { pending: list.filter(c => c.status === 'pending').length, failed: list.filter(c => c.status === 'error'), done: list.filter(c => c.status === 'done') };
}
