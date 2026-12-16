// Per-device settings kept in localStorage (API keys never leave the device except to the service they're for).
const KEY = 'recap.settings';
const DEFAULTS = {
  geminiKey: '',
  textModel: '',          // chosen automatically from the key's model list if blank
  audioModel: '',         // model used for transcription (blank = same as textModel)
  chunkSeconds: 60,       // how often audio is sent for transcription
  livePreview: true,      // instant on-device captions while Gemini catches up
  keepAudio: false,       // keep raw audio after transcription
  language: 'auto',       // transcript language hint
  myName: '',             // used to label your own speech
  theme: 'system',
  defaultTemplate: 'general',
  autoEnhance: true,      // enhance notes automatically when recording stops
  gistToken: '',
  gistId: '',
  autoSync: true,
  googleClientId: '',
  calendarConnected: false,
  lastSync: 0,
};

let cache;
export function getSettings() {
  if (!cache) {
    try { cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch { cache = { ...DEFAULTS }; }
  }
  return cache;
}
export function setSettings(patch) {
  cache = { ...getSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch {}
  window.dispatchEvent(new CustomEvent('settings-changed', { detail: patch }));
  return cache;
}
export function applyTheme() {
  const t = getSettings().theme;
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}
// A one-paste code to set up another device with the same keys.
export function exportDeviceCode() {
  const s = getSettings();
  const pick = ['geminiKey', 'textModel', 'audioModel', 'gistToken', 'gistId', 'googleClientId', 'myName', 'chunkSeconds'];
  const o = {}; pick.forEach(k => { if (s[k]) o[k] = s[k]; });
  return 'RECAP1.' + btoa(unescape(encodeURIComponent(JSON.stringify(o))));
}
export function importDeviceCode(code) {
  const m = /^RECAP1\.(.+)$/.exec(code.trim());
  if (!m) throw new Error('That is not a Recap device code.');
  const o = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
  return setSettings(o);
}
