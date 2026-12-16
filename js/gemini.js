// Minimal Gemini REST client (browser → Google directly; the key stays on this device).
import { getSettings, setSettings } from './settings.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export class GeminiError extends Error {
  constructor(message, { status, retryAfter } = {}) { super(message); this.status = status; this.retryAfter = retryAfter; }
}

function key() {
  const k = getSettings().geminiKey;
  if (!k) throw new GeminiError('Add your Gemini API key in Settings first.', { status: 401 });
  return k;
}

async function parseError(res) {
  let msg = `Gemini error ${res.status}`, retryAfter;
  try {
    const j = await res.json();
    msg = j.error?.message || msg;
    const ri = (j.error?.details || []).find(d => (d['@type'] || '').includes('RetryInfo'));
    if (ri?.retryDelay) retryAfter = parseFloat(ri.retryDelay) || undefined;
  } catch {}
  if (res.status === 429 && !retryAfter) retryAfter = 30;
  if (res.status === 429) msg = 'Gemini rate limit reached. ' + msg;
  return new GeminiError(msg, { status: res.status, retryAfter });
}

export async function listModels(apiKey = key()) {
  const out = [];
  let pageToken = '';
  do {
    const res = await fetch(`${BASE}/models?pageSize=200${pageToken ? '&pageToken=' + pageToken : ''}`, { headers: { 'x-goog-api-key': apiKey } });
    if (!res.ok) throw await parseError(res);
    const j = await res.json();
    out.push(...(j.models || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out
    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => ({ id: m.name.replace(/^models\//, ''), label: m.displayName || m.name, input: m.inputTokenLimit }));
}

// Pick a sensible default: newest general "flash" model (not lite/tts/live/image/embedding).
export function pickDefaultModel(models) {
  const bad = /(tts|live|image|embed|banana|aqa|learnlm|gemma|vision|thinking-exp|robotics|computer-use|native-audio)/i;
  const ver = id => parseFloat((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const pool = models.filter(m => /^gemini-/.test(m.id) && !bad.test(m.id));
  const rank = m => ver(m.id) * 10 + (/flash/.test(m.id) && !/lite/.test(m.id) ? 3 : /flash-lite/.test(m.id) ? 1 : /pro/.test(m.id) ? 0 : 0) - (/preview|exp/.test(m.id) ? 0.5 : 0);
  pool.sort((a, b) => rank(b) - rank(a));
  return pool[0]?.id || 'gemini-2.5-flash';
}

export function textModel() { return getSettings().textModel || 'gemini-2.5-flash'; }
export function audioModel() { return getSettings().audioModel || textModel(); }

export async function ensureModels() {
  const s = getSettings();
  if (s.textModel) return;
  const models = await listModels();
  setSettings({ textModel: pickDefaultModel(models) });
}

function body({ system, contents, json, schema, temperature }) {
  const b = { contents };
  if (system) b.systemInstruction = { parts: [{ text: system }] };
  b.generationConfig = { temperature: temperature ?? 0.4 };
  if (json) { b.generationConfig.responseMimeType = 'application/json'; if (schema) b.generationConfig.responseSchema = schema; }
  return b;
}

export async function generate({ model = textModel(), system, contents, json = false, schema, temperature, signal }) {
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify(body({ system, contents, json, schema, temperature })),
  });
  if (!res.ok) throw await parseError(res);
  const j = await res.json();
  const cand = j.candidates?.[0];
  if (!cand) throw new GeminiError(j.promptFeedback?.blockReason ? `Blocked: ${j.promptFeedback.blockReason}` : 'Gemini returned no answer.');
  const text = (cand.content?.parts || []).map(p => p.text || '').join('');
  if (json) {
    try { return JSON.parse(text); }
    catch { const m = text.match(/[\[{][\s\S]*[\]}]/); if (m) return JSON.parse(m[0]); throw new GeminiError('Could not read Gemini\'s JSON answer.'); }
  }
  return text;
}

// Streams text; onText(fullTextSoFar) is called as chunks arrive. Resolves to the final text.
export async function stream({ model = textModel(), system, contents, temperature, signal, onText }) {
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify(body({ system, contents, temperature })),
  });
  if (!res.ok) throw await parseError(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
        if (t) { full += t; onText?.(full); }
      } catch {}
    }
  }
  return full;
}

export const userText = text => [{ role: 'user', parts: [{ text }] }];

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
