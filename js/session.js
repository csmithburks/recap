// The one active recording (if any). Lives outside the views so you can browse other notes while recording.
import { Recorder } from './recorder.js';
import { LivePreview, livePreviewSupported } from './livepreview.js';
import { enqueue, transcriberStatus } from './transcriber.js';
import { meetings } from './store.js';
import { getSettings } from './settings.js';
import { toast } from './ui.js';

export const session = new EventTarget();
let rec = null, preview = null, meetingId = null, startedWall = 0;

export const activeMeetingId = () => meetingId;
export const recorderState = () => rec?.state || 'idle';
export const elapsed = () => rec?.elapsed || 0;
export const preview_ = () => preview;
export const hasSystemAudio = () => !!rec?.hasSystem;

transcriberStatus.addEventListener('segments', e => { if (preview && e.detail.meetingId === meetingId) preview.trimBefore(e.detail.until); });

export async function startRecording(id, { withSystemAudio = false } = {}) {
  if (rec && rec.state !== 'idle') { if (meetingId === id) return; throw new Error('Another note is already recording. Stop it first.'); }
  const s = getSettings();
  const m = await meetings.get(id);
  // Resume after a previous stop: new audio continues the timeline.
  const offset = m.durationSec || 0;
  rec = new Recorder({ chunkSeconds: Math.max(15, Math.min(300, +s.chunkSeconds || 60)) });
  rec.addEventListener('chunk', e => enqueue(id, e.detail));
  rec.addEventListener('warning', e => toast(e.detail));
  rec.addEventListener('level', e => session.dispatchEvent(new CustomEvent('level', { detail: e.detail })));
  rec.addEventListener('state', () => session.dispatchEvent(new Event('state')));
  meetingId = id;
  try { await rec.start({ withSystemAudio, startOffset: offset }); }
  catch (e) { meetingId = null; rec = null; session.dispatchEvent(new Event('state')); throw e; }
  startedWall = Date.now();
  if (!m.startedAt) await meetings.update(id, { startedAt: startedWall });
  if (s.livePreview && livePreviewSupported() && !/iPhone|iPad/i.test(navigator.userAgent)) {
    preview = new LivePreview(s.language);
    preview.addEventListener('update', () => session.dispatchEvent(new Event('preview')));
    preview.start(() => rec?.elapsed || 0);
  }
  session.dispatchEvent(new Event('state'));
}

export function pauseRecording() { rec?.pause(); }
export function resumeRecording() { rec?.resume(); }

export async function stopRecording() {
  if (!rec) return null;
  const id = meetingId, r = rec;
  preview?.stop(); preview = null;
  await r.stop();
  const m = await meetings.get(id);
  await meetings.update(id, { endedAt: Date.now(), durationSec: Math.round(r.elapsed) });
  rec = null; meetingId = null;
  session.dispatchEvent(new Event('state'));
  session.dispatchEvent(new CustomEvent('stopped', { detail: { meetingId: id } }));
  return m;
}

window.addEventListener('beforeunload', e => { if (rec && rec.state !== 'idle') { e.preventDefault(); e.returnValue = ''; } });
