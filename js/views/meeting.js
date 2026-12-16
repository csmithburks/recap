import { h, icon, toast, modal, prompt, confirmBox, debounce, copyText, downloadFile, relDay, timeOf, initials } from '../ui.js';
import { meetings, folders, templates, recipes, onChange, uid } from '../store.js';
import { renderMarkdown, markdownToText } from '../markdown.js';
import { enhanceNotes, runRecipe, chatAboutMeeting, fmtTime, quickTitle } from '../ai.js';
import { startRecording, stopRecording, pauseRecording, resumeRecording, activeMeetingId, recorderState, elapsed, preview_, session, hasSystemAudio } from '../session.js';
import { transcriberStatus, getTranscriberStatus, pendingFor, retryFailed, enqueue } from '../transcriber.js';
import { systemAudioSupported, fileToChunks } from '../recorder.js';
import { getSettings, setSettings } from '../settings.js';
import { navigate } from '../app.js';

export async function renderMeeting(root, id) {
  let m = await meetings.get(id);
  if (!m || m.deleted) { root.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'empty' }, h('h3', {}, 'Note not found'), h('a', { class: 'btn', href: '#/' }, 'Back to notes')))); return {}; }
  const cleanups = [];
  const s = getSettings();
  const isWide = () => window.matchMedia('(min-width: 980px)').matches;
  let view = m.enhanced ? 'enhanced' : 'mine';   // notes sub-view
  let tab = 'notes';                              // mobile tab
  let sideTab = 'transcript';                     // desktop side panel
  let editingEnhanced = false;
  let aiBusy = null;                              // AbortController while AI writes
  let chatBusy = null;

  const save = debounce(patch => meetings.update(id, patch), 500);
  const tplList = await templates.all();
  const recipeList = await recipes.all();
  const folderList = await folders.all();

  // ---------- header ----------
  const title = h('textarea', { class: 'title-input', rows: 1, placeholder: 'Untitled note', 'aria-label': 'Title' });
  title.value = m.title || '';
  const sizeTitle = () => { title.style.height = 'auto'; title.style.height = title.scrollHeight + 'px'; };
  title.addEventListener('input', () => { title.value = title.value.replace(/\n/g, ' '); m.title = title.value; save({ title: title.value }); sizeTitle(); });
  title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); myNotes.focus(); } });
  const titleObs = new ResizeObserver(sizeTitle); titleObs.observe(title); cleanups.push(() => titleObs.disconnect());
  const folderSel = h('select', { class: 'select small', 'aria-label': 'Folder' },
    h('option', { value: '' }, 'No folder'), folderList.map(f => h('option', { value: f.id, selected: f.id === m.folderId }, f.name)), h('option', { value: '__new' }, '+ New folder…'));
  folderSel.addEventListener('change', async () => {
    let v = folderSel.value;
    if (v === '__new') { const name = await prompt('New folder', 'Folder name'); if (!name) { folderSel.value = m.folderId || ''; return; } const f = await folders.create(name); folderSel.insertBefore(h('option', { value: f.id }, name), folderSel.lastChild); v = f.id; folderSel.value = v; }
    m.folderId = v || null; meetings.update(id, { folderId: m.folderId });
  });
  const attendeeChips = h('div', { class: 'chips' });
  const drawAttendees = () => attendeeChips.replaceChildren(
    ...(m.attendees || []).map(a => h('a', { class: 'chip', href: `#/people/${encodeURIComponent((a.email || a.name).toLowerCase())}`, title: a.email || '' }, h('span', { class: 'avatar xs' }, initials(a.name)), a.name)),
    h('button', { class: 'chip add', onclick: editAttendees }, icon('plus', 14), (m.attendees || []).length ? '' : 'Add people'));
  const dateLabel = h('span', { class: 'muted' });
  const drawDate = () => { const t = m.startedAt || m.createdAt; dateLabel.textContent = `${relDay(t)} · ${timeOf(t)}${m.durationSec ? ` · ${Math.max(1, Math.round(m.durationSec / 60))} min` : ''}`; };

  const menuBtn = h('button', { class: 'icon-btn', 'aria-label': 'More actions', onclick: openMenu }, icon('more'));
  const shareBtn = h('button', { class: 'btn ghost small', onclick: openShare }, icon('share', 16), h('span', { class: 'hide-sm' }, 'Share'));
  const header = h('div', { class: 'note-head' },
    h('div', { class: 'note-head-top' },
      h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Back' }, icon('back')),
      h('div', { class: 'spacer' }), shareBtn, menuBtn),
    title,
    h('div', { class: 'note-meta' }, dateLabel, folderSel, attendeeChips));

  // ---------- recording bar ----------
  const recBar = h('div', { class: 'recbar' });
  const sysToggle = h('input', { type: 'checkbox', id: 'sys-audio', checked: s.includeSystemAudio ?? true });
  sysToggle.addEventListener('change', () => setSettings({ includeSystemAudio: sysToggle.checked }));
  const timer = h('span', { class: 'timer' }, '0:00');
  const meterMic = h('span', { class: 'meter-fill' }), meterSys = h('span', { class: 'meter-fill sys' });
  const statusLine = h('div', { class: 'status-line', 'aria-live': 'polite' });

  function drawRecBar() {
    const mine = activeMeetingId() === id;
    const st = mine ? recorderState() : 'idle';
    recBar.className = 'recbar' + (st === 'recording' ? ' live' : st === 'paused' ? ' paused' : '');
    if (st === 'recording' || st === 'paused') {
      recBar.replaceChildren(
        h('span', { class: 'rec-dot' + (st === 'paused' ? ' paused' : '') }),
        timer,
        h('div', { class: 'meters', title: 'Mic / computer audio level' }, h('span', { class: 'meter' }, meterMic), hasSystemAudio() ? h('span', { class: 'meter' }, meterSys) : null),
        h('div', { class: 'spacer' }),
        st === 'recording' ? h('button', { class: 'btn small ghost', onclick: () => pauseRecording() }, icon('pause', 16), 'Pause') : h('button', { class: 'btn small', onclick: () => resumeRecording() }, icon('mic', 16), 'Resume'),
        h('button', { class: 'btn small danger', onclick: stop }, icon('stop', 16), 'Stop'));
    } else if (activeMeetingId() && !mine) {
      recBar.replaceChildren(h('span', { class: 'muted' }, 'Another note is recording.'), h('a', { class: 'btn small', href: `#/m/${activeMeetingId()}` }, 'Go to it'));
    } else {
      recBar.replaceChildren(
        h('button', { class: 'btn record', onclick: start }, icon('mic', 18), m.transcript?.length || m.durationSec ? 'Resume recording' : 'Start recording'),
        systemAudioSupported() ? h('label', { class: 'toggle', for: 'sys-audio', title: 'Also capture the other people on a video call (pick the meeting tab or your whole screen, and tick "Share audio").' }, sysToggle, h('span', {}, 'Include computer audio')) : h('span', { class: 'muted small-text' }, 'Mic recording · keep the screen on'),
        h('div', { class: 'spacer' }));
    }
    drawStatus();
  }

  async function drawStatus() {
    const st = getTranscriberStatus();
    const p = await pendingFor(id);
    statusLine.replaceChildren();
    if (p.failed.length) {
      statusLine.append(h('span', { class: 'warn' }, `${p.failed.length} audio clip(s) failed: ${p.failed[0].error || 'error'}`), h('button', { class: 'btn small ghost', onclick: () => retryFailed(id) }, 'Retry'));
    } else if (p.pending) {
      statusLine.append(h('span', { class: 'spinner' }), h('span', {}, st.meetingId === id || st.state !== 'working' ? (st.message || 'Transcribing…') : `Waiting to transcribe ${p.pending} clip(s)…`));
    } else if (aiBusy) {
      statusLine.append(h('span', { class: 'spinner' }), h('span', {}, 'Writing your notes…'), h('button', { class: 'btn small ghost', onclick: () => aiBusy?.abort() }, 'Cancel'));
    }
  }

  async function start() {
    if (!getSettings().geminiKey) { toast('Add your free Gemini API key in Settings to transcribe.', 'error'); navigate('#/settings'); return; }
    try { await startRecording(id, { withSystemAudio: systemAudioSupported() && sysToggle.checked }); }
    catch (e) { toast(e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser settings.' : e.message, 'error'); }
  }
  async function stop() {
    await stopRecording();
    m = await meetings.get(id); drawDate();
    if (getSettings().autoEnhance) waitThenEnhance();
  }
  async function waitThenEnhance() {
    for (let i = 0; i < 600; i++) {   // up to ~10 min of catch-up
      const p = await pendingFor(id);
      if (!p.pending) break;
      await new Promise(r => setTimeout(r, 1000));
    }
    m = await meetings.get(id);
    if ((m.transcript || []).length || m.myNotes.trim()) enhance();
  }

  session.addEventListener('level', onLevel); cleanups.push(() => session.removeEventListener('level', onLevel));
  function onLevel(e) { timer.textContent = fmtTime(e.detail.elapsed); meterMic.style.width = Math.round(e.detail.mic * 100) + '%'; meterSys.style.width = Math.round(e.detail.system * 100) + '%'; }
  const onState = () => { drawRecBar(); drawTranscript(); }; session.addEventListener('state', onState); cleanups.push(() => session.removeEventListener('state', onState));
  const onPreview = () => drawTranscript(); session.addEventListener('preview', onPreview); cleanups.push(() => session.removeEventListener('preview', onPreview));
  const onTStatus = () => drawStatus(); transcriberStatus.addEventListener('status', onTStatus); cleanups.push(() => transcriberStatus.removeEventListener('status', onTStatus));

  // ---------- notes ----------
  const notesPane = h('section', { class: 'pane notes-pane' });
  const myNotes = h('textarea', { class: 'notes-editor', placeholder: 'Jot notes here — rough is fine.\n\nRecap will merge them with the transcript into clean notes when you\'re done.', 'aria-label': 'My notes' });
  myNotes.value = m.myNotes || '';
  myNotes.addEventListener('input', () => { m.myNotes = myNotes.value; save({ myNotes: myNotes.value }); autosize(); });
  const autosize = () => { myNotes.style.height = 'auto'; myNotes.style.height = Math.max(260, myNotes.scrollHeight + 4) + 'px'; };
  const enhancedView = h('div', { class: 'md enhanced' });
  const enhancedEdit = h('textarea', { class: 'notes-editor', 'aria-label': 'Edit enhanced notes' });
  enhancedEdit.addEventListener('input', () => { m.enhanced = enhancedEdit.value; save({ enhanced: enhancedEdit.value }); });
  const tplSel = h('select', { class: 'select small', 'aria-label': 'Template' }, tplList.map(t => h('option', { value: t.id, selected: t.id === (m.templateId || s.defaultTemplate) }, `${t.icon || '📄'} ${t.name}`)));
  tplSel.addEventListener('change', () => { m.templateId = tplSel.value; meetings.update(id, { templateId: tplSel.value }); });
  const recipesBox = h('div', { class: 'recipes' });
  const recipeResults = h('div', { class: 'recipe-results' });

  function drawNotes() {
    const hasEnh = !!(m.enhanced || '').trim();
    const seg = h('div', { class: 'seg' },
      h('button', { class: view === 'enhanced' ? 'on' : '', disabled: !hasEnh && !aiBusy, onclick: () => { view = 'enhanced'; drawNotes(); } }, icon('sparkle', 14), 'Enhanced'),
      h('button', { class: view === 'mine' ? 'on' : '', onclick: () => { view = 'mine'; editingEnhanced = false; drawNotes(); } }, 'My notes'));
    const enhanceBtn = h('button', { class: 'btn primary small', disabled: !!aiBusy, onclick: enhance }, icon('sparkle', 16), hasEnh ? 'Regenerate' : 'Enhance notes');
    const toolbar = h('div', { class: 'notes-toolbar' }, seg, h('div', { class: 'spacer' }), tplSel, enhanceBtn);
    let body;
    if (view === 'mine') { body = myNotes; setTimeout(autosize); }
    else if (editingEnhanced) { enhancedEdit.value = m.enhanced; body = h('div', {}, enhancedEdit, h('button', { class: 'btn small', onclick: () => { editingEnhanced = false; drawNotes(); } }, icon('check', 14), 'Done editing')); setTimeout(() => { enhancedEdit.style.height = Math.max(300, enhancedEdit.scrollHeight + 4) + 'px'; }); }
    else {
      enhancedView.innerHTML = renderMarkdown(m.enhanced || '');
      body = h('div', {}, enhancedView, hasEnh && !aiBusy ? h('div', { class: 'enh-actions' },
        h('button', { class: 'btn small ghost', onclick: () => { editingEnhanced = true; drawNotes(); } }, icon('edit', 14), 'Edit'),
        h('button', { class: 'btn small ghost', onclick: () => copyText(m.enhanced) }, icon('copy', 14), 'Copy'),
        m.enhancedAt ? h('span', { class: 'muted small-text' }, `Written ${relDay(m.enhancedAt).toLowerCase()} at ${timeOf(m.enhancedAt)}`) : null) : null);
    }
    recipesBox.replaceChildren(h('span', { class: 'muted small-text' }, 'Quick asks:'), ...recipeList.map(r => h('button', { class: 'chip', disabled: !!aiBusy, onclick: () => doRecipe(r) }, `${r.icon || '✨'} ${r.name}`)));
    drawRecipeResults();
    notesPane.replaceChildren(toolbar, body, recipesBox, recipeResults);
  }

  function drawRecipeResults() {
    recipeResults.replaceChildren(...(m.recipeResults || []).slice().reverse().map(r => h('div', { class: 'card result' },
      h('div', { class: 'card-head' }, h('strong', {}, r.name), h('div', { class: 'spacer' }),
        h('button', { class: 'icon-btn', 'aria-label': 'Copy', onclick: () => copyText(r.text) }, icon('copy', 16)),
        h('button', { class: 'icon-btn', 'aria-label': 'Remove', onclick: () => { m.recipeResults = m.recipeResults.filter(x => x.id !== r.id); meetings.update(id, { recipeResults: m.recipeResults }); drawRecipeResults(); } }, icon('x', 16))),
      h('div', { class: 'md', html: renderMarkdown(r.text) }))));
  }

  async function enhance() {
    if (aiBusy) return;
    if (!getSettings().geminiKey) { toast('Add your Gemini API key in Settings.', 'error'); return; }
    m = await meetings.get(id);
    if (!(m.transcript || []).length && !m.myNotes.trim()) { toast('Record something or write a few notes first.'); return; }
    const tpl = await templates.get(tplSel.value);
    aiBusy = new AbortController(); view = 'enhanced'; editingEnhanced = false;
    const before = m.enhanced;
    drawNotes(); drawStatus();
    try {
      const out = await enhanceNotes(m, tpl, { signal: aiBusy.signal, onText: (body, t) => { enhancedView.innerHTML = renderMarkdown(body); if (t && !m.title) title.placeholder = t; } });
      const patch = { enhanced: out.body, enhancedAt: Date.now(), templateId: tplSel.value };
      if (!m.title.trim() && out.title) { patch.title = out.title; title.value = out.title; }
      Object.assign(m, patch);
      await meetings.update(id, patch);
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error');
      m.enhanced = before; if (!before) view = 'mine';
    } finally { aiBusy = null; drawNotes(); drawStatus(); }
  }

  async function doRecipe(r) {
    if (aiBusy) return;
    m = await meetings.get(id);
    if (!(m.transcript || []).length && !m.myNotes.trim() && !m.enhanced) { toast('Nothing to work with yet.'); return; }
    aiBusy = new AbortController();
    const live = h('div', { class: 'card result' }, h('div', { class: 'card-head' }, h('strong', {}, r.name), h('span', { class: 'spinner' })), h('div', { class: 'md' }));
    recipeResults.prepend(live);
    drawStatus();
    try {
      const text = await runRecipe(m, r, { signal: aiBusy.signal, onText: t => (live.lastChild.innerHTML = renderMarkdown(t)) });
      m.recipeResults = [...(m.recipeResults || []), { id: uid(), recipeId: r.id, name: r.name, text, at: Date.now() }];
      await meetings.update(id, { recipeResults: m.recipeResults });
    } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'error'); }
    finally { aiBusy = null; drawNotes(); drawStatus(); }
  }

  // ---------- transcript ----------
  const transcriptPane = h('section', { class: 'pane transcript-pane' });
  const tList = h('div', { class: 'transcript' });
  function drawTranscript() {
    const segs = m.transcript || [];
    const groups = [];
    for (const sgm of segs) { const g = groups[groups.length - 1]; if (g && g.speaker === sgm.speaker && sgm.t - g.end < 45) { g.text.push(sgm.text); g.end = sgm.t; } else groups.push({ speaker: sgm.speaker, t: sgm.t, end: sgm.t, text: [sgm.text] }); }
    const nearBottom = tList.scrollHeight - tList.scrollTop - tList.clientHeight < 80;
    tList.replaceChildren(...groups.map(g => h('div', { class: 'utt' + (g.speaker === 'Me' ? ' me' : '') },
      h('div', { class: 'utt-head' }, h('span', { class: 'speaker' }, g.speaker), h('span', { class: 'ts' }, fmtTime(g.t))),
      h('div', { class: 'utt-text' }, g.text.join(' ')))));
    const pv = activeMeetingId() === id ? preview_() : null;
    if (pv && (pv.phrases.length || pv.interim)) tList.append(h('div', { class: 'utt preview' }, h('div', { class: 'utt-head' }, h('span', { class: 'speaker' }, 'Live'), h('span', { class: 'ts' }, 'catching up…')), h('div', { class: 'utt-text' }, [...pv.phrases.map(p => p.text), pv.interim].filter(Boolean).join(' '))));
    if (!tList.childElementCount) tList.append(h('div', { class: 'empty small' }, h('p', {}, activeMeetingId() === id ? `Listening… the transcript appears here every ${getSettings().chunkSeconds}s.` : 'No transcript yet. Record, upload audio, or paste a transcript.')));
    if (nearBottom) tList.scrollTop = tList.scrollHeight;
  }
  transcriptPane.append(
    h('div', { class: 'pane-head' }, h('strong', {}, 'Transcript'), h('div', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: 'Copy transcript', 'aria-label': 'Copy transcript', onclick: () => copyText(plainTranscript()) }, icon('copy', 16))),
    tList);
  const plainTranscript = () => (m.transcript || []).map(x => `[${fmtTime(x.t)}] ${x.speaker}: ${x.text}`).join('\n');

  // ---------- chat ----------
  const chatPane = h('section', { class: 'pane chat-pane' });
  const chatLog = h('div', { class: 'chat-log' });
  const chatInput = h('textarea', { class: 'chat-input', rows: 1, placeholder: 'Ask about this meeting…', 'aria-label': 'Ask about this meeting' });
  const sendBtn = h('button', { class: 'icon-btn send', 'aria-label': 'Send', onclick: () => ask() }, icon('send', 18));
  chatInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } });
  const suggestions = ['What did I commit to?', 'Summarize what they said about next steps', 'What should I follow up on?'];
  function drawChat() {
    chatLog.replaceChildren(...(m.chat || []).map(c => h('div', { class: 'msg ' + c.role }, c.role === 'user' ? h('div', { class: 'bubble' }, c.text) : h('div', { class: 'bubble md', html: renderMarkdown(c.text) }))));
    if (!(m.chat || []).length) chatLog.append(h('div', { class: 'suggest' }, suggestions.map(q => h('button', { class: 'chip', onclick: () => ask(q) }, q))));
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  async function ask(q) {
    const text = (q || chatInput.value).trim();
    if (!text || chatBusy) return;
    chatInput.value = '';
    m = await meetings.get(id);
    const history = [...(m.chat || []), { role: 'user', text, at: Date.now() }];
    m.chat = history; drawChat();
    const bubble = h('div', { class: 'bubble md' }, h('span', { class: 'spinner' }));
    chatLog.append(h('div', { class: 'msg model' }, bubble));
    chatBusy = new AbortController();
    try {
      const answer = await chatAboutMeeting(m, history, { signal: chatBusy.signal, onText: t => { bubble.innerHTML = renderMarkdown(t); chatLog.scrollTop = chatLog.scrollHeight; } });
      m.chat = [...history, { role: 'model', text: answer, at: Date.now() }];
      await meetings.update(id, { chat: m.chat });
    } catch (e) { bubble.textContent = e.message; m.chat = history; await meetings.update(id, { chat: history }); }
    finally { chatBusy = null; drawChat(); }
  }
  chatPane.append(h('div', { class: 'pane-head' }, h('strong', {}, 'Ask'), h('div', { class: 'spacer' }),
    h('button', { class: 'btn small ghost', onclick: async () => { m.chat = []; await meetings.update(id, { chat: [] }); drawChat(); } }, 'Clear')),
    chatLog, h('div', { class: 'chat-box' }, chatInput, sendBtn));

  // ---------- layout ----------
  const tabs = h('div', { class: 'tabs only-narrow' });
  const side = h('aside', { class: 'side' });
  const sideTabs = h('div', { class: 'seg side-tabs' });
  const main = h('div', { class: 'note-body' });
  function layout() {
    if (isWide()) {
      sideTabs.replaceChildren(
        h('button', { class: sideTab === 'transcript' ? 'on' : '', onclick: () => { sideTab = 'transcript'; layout(); } }, 'Transcript'),
        h('button', { class: sideTab === 'chat' ? 'on' : '', onclick: () => { sideTab = 'chat'; layout(); } }, 'Ask'));
      side.replaceChildren(sideTabs, sideTab === 'transcript' ? transcriptPane : chatPane);
      main.replaceChildren(h('div', { class: 'note-col' }, notesPane), side);
      tabs.replaceChildren();
    } else {
      tabs.replaceChildren(...[['notes', 'Notes'], ['transcript', 'Transcript'], ['chat', 'Ask']].map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; layout(); } }, l)));
      main.replaceChildren(tab === 'notes' ? notesPane : tab === 'transcript' ? transcriptPane : chatPane);
    }
    if (sideTab === 'chat' || tab === 'chat') setTimeout(() => (chatLog.scrollTop = chatLog.scrollHeight));
  }
  const mq = window.matchMedia('(min-width: 980px)');
  const onMq = () => layout(); mq.addEventListener('change', onMq); cleanups.push(() => mq.removeEventListener('change', onMq));

  root.replaceChildren(h('div', { class: 'page note' }, header, recBar, statusLine, tabs, main));
  drawDate(); drawAttendees(); drawRecBar(); drawNotes(); drawTranscript(); drawChat(); layout();
  if (!m.title && !m.myNotes && !(m.transcript || []).length) setTimeout(() => (isWide() ? myNotes : title).focus(), 50);

  // Live updates (transcription, other devices).
  cleanups.push(onChange(async (kind, cid) => {
    if (kind !== 'meetings' || (cid && cid !== id)) return;
    const fresh = await meetings.get(id);
    if (!fresh || fresh.deleted) { navigate('#/'); return; }
    const tChanged = (fresh.transcript || []).length !== (m.transcript || []).length;
    m.transcript = fresh.transcript; m.durationSec = fresh.durationSec; m.startedAt = fresh.startedAt; m.attendees = fresh.attendees;
    if (document.activeElement !== title) { m.title = fresh.title; title.value = fresh.title; }
    if (document.activeElement !== myNotes && fresh.myNotes !== m.myNotes) { m.myNotes = fresh.myNotes; myNotes.value = fresh.myNotes; }
    if (!aiBusy && !editingEnhanced && fresh.enhanced !== m.enhanced) { m.enhanced = fresh.enhanced; m.enhancedAt = fresh.enhancedAt; if (view === 'enhanced') drawNotes(); }
    if (!aiBusy) m.recipeResults = fresh.recipeResults;
    if (!chatBusy) m.chat = fresh.chat;
    if (tChanged) drawTranscript();
    drawDate(); drawAttendees(); drawStatus();
  }));

  // ---------- menus ----------
  async function editAttendees() {
    const rows = h('div', { class: 'stack' });
    const list = [...(m.attendees || [])];
    const draw = () => rows.replaceChildren(...list.map((a, i) => h('div', { class: 'att-row' }, h('span', { class: 'avatar xs' }, initials(a.name)), h('span', {}, a.name), h('span', { class: 'muted' }, a.email || ''), h('div', { class: 'spacer' }), h('button', { class: 'icon-btn', 'aria-label': `Remove ${a.name}`, onclick: () => { list.splice(i, 1); draw(); } }, icon('x', 14)))));
    const name = h('input', { class: 'input', placeholder: 'Name', 'aria-label': 'Name' });
    const email = h('input', { class: 'input', placeholder: 'Email (optional)', type: 'email', 'aria-label': 'Email' });
    const add = () => { if (!name.value.trim() && !email.value.trim()) return; list.push({ name: name.value.trim() || email.value.split('@')[0], email: email.value.trim() }); name.value = ''; email.value = ''; draw(); name.focus(); };
    [name, email].forEach(x => x.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }));
    draw();
    const res = await modal('People in this meeting', h('div', { class: 'stack' }, rows, h('div', { class: 'row-inputs' }, name, email, h('button', { class: 'btn', onclick: add }, 'Add'))), [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, value: 'ok' }]);
    if (res === 'ok') { add(); m.attendees = list; await meetings.update(id, { attendees: list }); drawAttendees(); }
  }

  function fullMarkdown() {
    return [`# ${m.title || 'Untitled note'}`, `${relDay(m.startedAt || m.createdAt)} · ${timeOf(m.startedAt || m.createdAt)}${(m.attendees || []).length ? ' · ' + m.attendees.map(a => a.name).join(', ') : ''}`, '', (m.enhanced || m.myNotes || '').trim()].join('\n');
  }
  async function openShare() {
    m = await meetings.get(id);
    const md = fullMarkdown();
    const fname = (m.title || 'note').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'note';
    const opt = (ic, label, fn) => h('button', { class: 'menu-item', onclick: () => { fn(); document.querySelector('.modal-wrap')?.remove(); } }, icon(ic, 16), label);
    modal('Share & export', h('div', { class: 'menu' },
      opt('copy', 'Copy notes (Markdown)', () => copyText(md)),
      opt('copy', 'Copy notes (plain text)', () => copyText(markdownToText(md))),
      navigator.share ? opt('share', 'Share…', () => navigator.share({ title: m.title || 'Meeting notes', text: markdownToText(md) }).catch(() => {})) : null,
      opt('send', 'Email notes', () => { const to = (m.attendees || []).map(a => a.email).filter(Boolean).join(','); location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent('Notes: ' + (m.title || 'our meeting'))}&body=${encodeURIComponent(markdownToText(md))}`; }),
      opt('download', 'Download notes (.md)', () => downloadFile(fname + '.md', md)),
      opt('download', 'Download transcript (.txt)', () => downloadFile(fname + ' transcript.txt', plainTranscript(), 'text/plain')),
    ));
  }
  async function openMenu() {
    const opt = (ic, label, fn, cls = '') => h('button', { class: 'menu-item ' + cls, onclick: () => { document.querySelector('.modal-wrap')?.remove(); fn(); } }, icon(ic, 16), label);
    modal('Note', h('div', { class: 'menu' },
      opt('upload', 'Transcribe an audio/video file…', uploadAudio),
      opt('edit', 'Paste a transcript…', pasteTranscript),
      opt('sparkle', 'Suggest a title', async () => { try { const t = await quickTitle(await meetings.get(id)); if (t) { title.value = t; m.title = t; meetings.update(id, { title: t }); } } catch (e) { toast(e.message, 'error'); } }),
      opt('calendar', 'Change date & time…', changeDate),
      opt('x', 'Clear transcript', async () => { if (await confirmBox('Clear transcript?', 'The transcript for this note will be removed.', 'Clear')) { await meetings.update(id, { transcript: [], transcribedUntil: 0, durationSec: 0 }); } }),
      opt('trash', 'Delete note', async () => { if (await confirmBox('Delete this note?', 'It will be removed from all your devices.')) { if (activeMeetingId() === id) await stopRecording(); await meetings.remove(id); navigate('#/'); } }, 'danger'),
    ));
  }
  async function changeDate() {
    const d = new Date(m.startedAt || m.createdAt);
    const pad = n => String(n).padStart(2, '0');
    const input = h('input', { class: 'input', type: 'datetime-local', value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` });
    if (await modal('Date & time', input, [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, value: 'ok' }]) === 'ok' && input.value) { m.startedAt = new Date(input.value).getTime(); await meetings.update(id, { startedAt: m.startedAt }); drawDate(); }
  }
  function uploadAudio() {
    const inp = h('input', { type: 'file', accept: 'audio/*,video/*' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      if (!getSettings().geminiKey) { toast('Add your Gemini API key in Settings first.', 'error'); return; }
      toast('Preparing audio…');
      try {
        const offset = m.durationSec || 0;
        const { chunks, durationSec } = await fileToChunks(f, 300);
        for (const c of chunks) await enqueue(id, { ...c, startSec: c.startSec + offset, wav: c.wav });
        await meetings.update(id, { durationSec: Math.round(offset + durationSec), startedAt: m.startedAt || f.lastModified || Date.now() });
        toast(`Transcribing ${Math.round(durationSec / 60)} min of audio…`);
        if (getSettings().autoEnhance) waitThenEnhance();
      } catch (e) { toast('Could not read that file: ' + e.message, 'error'); }
    });
    inp.click();
  }
  async function pasteTranscript() {
    const ta = h('textarea', { class: 'input', rows: 10, placeholder: 'Paste a transcript. Lines like "Name: text" keep speaker names.' });
    if (await modal('Paste transcript', ta, [{ label: 'Cancel', value: null }, { label: 'Add', primary: true, value: 'ok' }]) !== 'ok' || !ta.value.trim()) return;
    const base = (m.transcript || []).length ? m.transcript[m.transcript.length - 1].t + 1 : 0;
    const segs = ta.value.split(/\n+/).map(l => l.trim()).filter(Boolean).map((l, i) => {
      const mm = /^(?:\[?([\d:]+)\]?\s*)?([^:]{1,40}):\s+(.+)$/.exec(l);
      return mm ? { t: base + i, speaker: mm[2].trim(), text: mm[3] } : { t: base + i, speaker: 'Speaker', text: l };
    });
    await meetings.update(id, { transcript: [...(m.transcript || []), ...segs] });
    toast(`Added ${segs.length} lines`);
  }

  return { destroy: () => cleanups.forEach(f => f()) };
}
