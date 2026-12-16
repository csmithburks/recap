import { h, icon, toast, modal, confirmBox, downloadFile, copyText } from '../ui.js';
import { getSettings, setSettings, applyTheme, exportDeviceCode, importDeviceCode } from '../settings.js';
import { listModels, pickDefaultModel } from '../gemini.js';
import { exportAll, importAll, chunks as chunkStore } from '../store.js';
import { db } from '../db.js';
import { syncNow, syncEvents, syncConfigured } from '../sync.js';
import { connectCalendar, disconnectCalendar, calendarConnected } from '../calendar.js';

export async function renderSettings(root) {
  const s = getSettings();
  const field = (label, control, help) => h('div', { class: 'field' }, h('label', { class: 'label' }, label), control, help ? h('div', { class: 'help' }, help) : null);
  const bind = (el, key, conv = v => v) => { el.addEventListener('change', () => { setSettings({ [key]: conv(el.type === 'checkbox' ? el.checked : el.value) }); toast('Saved'); }); return el; };
  const toggle = (key, label) => h('label', { class: 'toggle' }, bind(h('input', { type: 'checkbox', checked: !!s[key] }), key), h('span', {}, label));

  // --- AI ---
  const keyInput = h('input', { class: 'input', type: 'password', value: s.geminiKey, placeholder: 'Paste your Gemini API key', autocomplete: 'off', 'aria-label': 'Gemini API key' });
  const modelSel = h('select', { class: 'select', 'aria-label': 'Notes model' });
  const audioSel = h('select', { class: 'select', 'aria-label': 'Transcription model' });
  const keyStatus = h('div', { class: 'help' });
  function fillModels(models) {
    const cur = getSettings();
    modelSel.replaceChildren(...models.map(m => h('option', { value: m.id, selected: m.id === cur.textModel }, m.id)));
    audioSel.replaceChildren(h('option', { value: '' }, 'Same as notes model'), ...models.map(m => h('option', { value: m.id, selected: m.id === cur.audioModel }, m.id)));
  }
  if (s.textModel) fillModels([{ id: s.textModel }].concat(s.audioModel && s.audioModel !== s.textModel ? [{ id: s.audioModel }] : []));
  async function testKey() {
    const k = keyInput.value.trim();
    setSettings({ geminiKey: k });
    if (!k) { keyStatus.textContent = 'No key set.'; return; }
    keyStatus.textContent = 'Checking…';
    try {
      const models = await listModels(k);
      const best = pickDefaultModel(models);
      if (!getSettings().textModel || !models.some(m => m.id === getSettings().textModel)) setSettings({ textModel: best });
      fillModels(models);
      keyStatus.textContent = `✓ Key works. ${models.length} models available. Using ${getSettings().textModel}.`;
      keyStatus.className = 'help ok';
    } catch (e) { keyStatus.textContent = '✗ ' + e.message; keyStatus.className = 'help bad'; }
  }
  keyInput.addEventListener('change', testKey);
  modelSel.addEventListener('change', () => { setSettings({ textModel: modelSel.value }); toast('Saved'); });
  audioSel.addEventListener('change', () => { setSettings({ audioModel: audioSel.value }); toast('Saved'); });

  const chunkSel = bind(h('select', { class: 'select', 'aria-label': 'Transcript update interval' }, [20, 30, 45, 60, 90, 120].map(n => h('option', { value: n, selected: +s.chunkSeconds === n }, `Every ${n} seconds`))), 'chunkSeconds', Number);
  const langSel = bind(h('select', { class: 'select', 'aria-label': 'Language' }, [['auto', 'Detect automatically'], ['en-US', 'English'], ['zh-CN', 'Chinese (Mandarin)'], ['es-ES', 'Spanish'], ['fr-FR', 'French'], ['de-DE', 'German'], ['ja-JP', 'Japanese'], ['ko-KR', 'Korean'], ['pt-BR', 'Portuguese']].map(([v, l]) => h('option', { value: v, selected: s.language === v }, l))), 'language');
  const nameInput = bind(h('input', { class: 'input', value: s.myName, placeholder: 'Your name', 'aria-label': 'Your name' }), 'myName');
  const themeSel = h('select', { class: 'select', 'aria-label': 'Theme' }, [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('option', { value: v, selected: s.theme === v }, l)));
  themeSel.addEventListener('change', () => { setSettings({ theme: themeSel.value }); applyTheme(); });

  // --- Sync ---
  const tokInput = h('input', { class: 'input', type: 'password', value: s.gistToken, placeholder: 'GitHub token with "gist" permission', autocomplete: 'off', 'aria-label': 'GitHub token' });
  const syncStatus = h('div', { class: 'help' }, s.lastSync ? `Last synced ${new Date(s.lastSync).toLocaleString()}` : 'Not synced yet.');
  tokInput.addEventListener('change', () => { setSettings({ gistToken: tokInput.value.trim(), gistId: '' }); if (tokInput.value.trim()) syncNow(); });
  const onSync = e => {
    const d = e.detail;
    syncStatus.className = 'help' + (d.state === 'error' ? ' bad' : d.state === 'ok' ? ' ok' : '');
    syncStatus.textContent = d.state === 'syncing' ? 'Syncing…' : d.state === 'error' ? '✗ ' + d.message : `✓ Synced ${new Date().toLocaleTimeString()} (${d.pulled} in, ${d.pushed} file(s) out)`;
  };
  syncEvents.addEventListener('status', onSync);

  // --- Calendar ---
  const cidInput = bind(h('input', { class: 'input', value: s.googleClientId, placeholder: 'xxxx.apps.googleusercontent.com', 'aria-label': 'Google OAuth client ID' }), 'googleClientId', v => v.trim());
  const calBtn = h('button', { class: 'btn' });
  const drawCal = () => { calBtn.replaceChildren(icon('calendar', 16), calendarConnected() ? 'Disconnect Google Calendar' : 'Connect Google Calendar'); };
  calBtn.addEventListener('click', async () => {
    if (calendarConnected()) { disconnectCalendar(); drawCal(); return; }
    try { await connectCalendar(); toast('Calendar connected'); } catch (e) { toast(e.message, 'error'); }
    drawCal();
  });
  drawCal();

  // --- Data ---
  async function doExport() { const data = await exportAll(); downloadFile(`recap-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json'); }
  function doImport() {
    const inp = h('input', { type: 'file', accept: 'application/json,.json' });
    inp.addEventListener('change', async () => { try { const n = await importAll(JSON.parse(await inp.files[0].text())); toast(`Imported ${n} item(s)`); } catch (e) { toast(e.message, 'error'); } });
    inp.click();
  }
  async function deviceCode() {
    const code = exportDeviceCode();
    await modal('Set up another device', h('div', { class: 'stack' },
      h('p', {}, 'Copy this code, open Recap on your other device, go to Settings → "Paste setup code". It contains your API keys, so only paste it somewhere private (like a note to yourself).'),
      h('textarea', { class: 'input mono', rows: 4, readOnly: true, value: code }),
      h('button', { class: 'btn primary', onclick: () => copyText(code) }, icon('copy', 16), 'Copy code')));
  }
  async function pasteCode() {
    const ta = h('textarea', { class: 'input mono', rows: 4, placeholder: 'RECAP1.…' });
    if (await modal('Paste setup code', ta, [{ label: 'Cancel', value: null }, { label: 'Apply', primary: true, value: 'ok' }]) !== 'ok') return;
    try { importDeviceCode(ta.value); toast('Device set up'); if (syncConfigured()) syncNow(); renderSettings(root); } catch (e) { toast(e.message, 'error'); }
  }
  async function wipe() {
    if (!await confirmBox('Erase this device?', 'Removes all notes, settings and keys from this browser. Notes already synced stay in your GitHub gist.', 'Erase')) return;
    for (const st of ['meetings', 'folders', 'templates', 'recipes', 'chunks']) await db.clear(st);
    localStorage.clear(); location.reload();
  }
  const pend = await chunkStore.pending();
  const { canInstall, isInstalled, installApp } = await import('../app.js');
  const installRow = h('div', { class: 'field' });
  const drawInstall = () => installRow.replaceChildren(
    isInstalled() ? h('div', { class: 'help ok' }, '✓ Running as an installed app.')
      : /iPhone|iPad/.test(navigator.userAgent) ? h('div', { class: 'help' }, 'To install on iPhone: open this page in Safari, tap Share, then "Add to Home Screen".')
      : canInstall() ? h('button', { class: 'btn primary', onclick: installApp }, icon('download', 16), 'Install Recap as an app')
      : h('div', { class: 'help' }, 'To install: use the install icon at the right of Chrome/Edge\'s address bar (or menu → Cast, save and share → Install page as app).'));
  drawInstall();
  window.addEventListener('install-available', drawInstall);

  root.replaceChildren(h('div', { class: 'page settings' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Settings')),

    h('section', { class: 'card' }, h('h2', {}, 'AI (Google Gemini)'),
      field('API key', h('div', { class: 'row-inputs' }, keyInput, h('button', { class: 'btn', onclick: testKey }, 'Test')),
        h('span', {}, 'Free from ', h('a', { href: 'https://aistudio.google.com/app/apikey', target: '_blank', rel: 'noopener' }, 'Google AI Studio'), '. Stored only on this device; requests go straight from your browser to Google.')),
      keyStatus,
      field('Notes & chat model', modelSel, 'Picked automatically when you test your key. Flash models are fast and free-tier friendly.'),
      field('Transcription model', audioSel),
      field('Update the transcript', chunkSel, 'Shorter = more live, but uses more of your free daily requests. 60s is a good balance.'),
      field('Meeting language', langSel),
      field('Your name', nameInput, 'Helps label your voice as "Me" in transcripts.'),
      toggle('livePreview', 'Show instant live captions while recording (Chrome/Edge on computers)'),
      toggle('autoEnhance', 'Write enhanced notes automatically when I stop recording'),
      toggle('keepAudio', 'Keep audio on this device after transcribing'),
      pend.length ? h('div', { class: 'help' }, `${pend.length} audio clip(s) waiting to be transcribed on this device.`) : null),

    h('section', { class: 'card' }, h('h2', {}, 'Sync laptop ↔ phone'),
      h('p', { class: 'help' }, 'Recap keeps everything on-device and syncs through a private GitHub Gist you own. Create a token at ', h('a', { href: 'https://github.com/settings/tokens/new?scopes=gist&description=Recap%20sync', target: '_blank', rel: 'noopener' }, 'github.com/settings/tokens'), ' with only the "gist" box ticked, then paste it on each device.'),
      field('GitHub token', h('div', { class: 'row-inputs' }, tokInput, h('button', { class: 'btn', onclick: () => syncNow() }, icon('sync', 16), 'Sync now'))),
      syncStatus,
      toggle('autoSync', 'Sync automatically'),
      h('div', { class: 'row-inputs' }, h('button', { class: 'btn ghost', onclick: deviceCode }, 'Copy setup code for another device'), h('button', { class: 'btn ghost', onclick: pasteCode }, 'Paste setup code'))),

    h('section', { class: 'card' }, h('h2', {}, 'Google Calendar (optional)'),
      h('p', { class: 'help' }, 'Shows upcoming meetings on Home and fills in titles and attendees. Needs a free OAuth client ID — see the README for the 3-minute setup.'),
      field('OAuth client ID', cidInput), calBtn),

    h('section', { class: 'card' }, h('h2', {}, 'Install & appearance'), installRow, field('Theme', themeSel)),

    h('section', { class: 'card' }, h('h2', {}, 'Your data'),
      h('div', { class: 'row-inputs wrap' },
        h('button', { class: 'btn', onclick: doExport }, icon('download', 16), 'Export backup'),
        h('button', { class: 'btn', onclick: doImport }, icon('upload', 16), 'Import backup'),
        h('button', { class: 'btn danger', onclick: wipe }, icon('trash', 16), 'Erase this device'))),
    h('p', { class: 'muted small-text center' }, 'Recap · your personal meeting notes')));
  if (s.geminiKey && !s.textModel) testKey();
  return { destroy: () => syncEvents.removeEventListener('status', onSync) };
}
