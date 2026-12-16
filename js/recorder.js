// Captures your mic, and optionally your computer's audio (the other people on a call),
// without joining the call as a bot. Audio is mixed to 16 kHz mono WAV chunks for transcription,
// while a per-second "who was talking" track (mic vs computer audio) helps label speakers.
const TARGET_RATE = 16000;

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const inp = inputs[0];
    if (inp && inp.length) {
      const a = inp[0] ? inp[0].slice(0) : null;
      const b = inp[1] ? inp[1].slice(0) : null;
      this.port.postMessage({ a, b }, [a && a.buffer, b && b.buffer].filter(Boolean));
    }
    return true;
  }
}
registerProcessor('recap-tap', Tap);`;

export function encodeWav(samples, rate = TARGET_RATE) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: 'audio/wav' });
}

export function resample(input, fromRate, toRate = TARGET_RATE) {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0; for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : input[start] || 0;
  }
  return out;
}

const rms = arr => { let s = 0; for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i]; return Math.sqrt(s / (arr.length || 1)); };

export function systemAudioSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/iPhone|iPad|Android/i.test(navigator.userAgent);
}

export class Recorder extends EventTarget {
  constructor({ chunkSeconds = 60 } = {}) {
    super();
    this.chunkSeconds = chunkSeconds;
    this.state = 'idle';
    this.elapsed = 0;        // seconds of captured audio
    this.hasSystem = false;
  }

  async start({ withSystemAudio = false, startOffset = 0 } = {}) {
    this.elapsed = startOffset;
    this.chunkStart = startOffset;
    this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (withSystemAudio) {
      try {
        this.display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false }, systemAudio: 'include', selfBrowserSurface: 'exclude' });
        this.display.getVideoTracks().forEach(t => t.stop()); // we only want the sound
        this.hasSystem = this.display.getAudioTracks().length > 0;
        if (!this.hasSystem) this.dispatchEvent(new CustomEvent('warning', { detail: 'No computer audio was shared. Tick "Share audio" (or "Share system audio") in the picker to capture the other side of the call.' }));
      } catch (e) {
        this.dispatchEvent(new CustomEvent('warning', { detail: 'Computer audio was not shared — recording your mic only.' }));
      }
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.rate = this.ctx.sampleRate;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    const merger = this.ctx.createChannelMerger(2);
    const micSrc = this.ctx.createMediaStreamSource(this.mic);
    const micMono = this.ctx.createGain(); micMono.channelCount = 1; micMono.channelCountMode = 'explicit';
    micSrc.connect(micMono).connect(merger, 0, 0);
    this.micAnalyser = this.ctx.createAnalyser(); micSrc.connect(this.micAnalyser);
    if (this.hasSystem) {
      const sysSrc = this.ctx.createMediaStreamSource(this.display);
      const sysMono = this.ctx.createGain(); sysMono.channelCount = 1; sysMono.channelCountMode = 'explicit';
      sysSrc.connect(sysMono).connect(merger, 0, 1);
      this.sysAnalyser = this.ctx.createAnalyser(); sysSrc.connect(this.sysAnalyser);
      this.display.getAudioTracks()[0].addEventListener('ended', () => this.dispatchEvent(new CustomEvent('warning', { detail: 'Computer audio sharing stopped. Still recording your mic.' })));
    }
    this.node = new AudioWorkletNode(this.ctx, 'recap-tap', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
    merger.connect(this.node);

    this.bufA = []; this.bufB = []; this.bufLen = 0;
    this.secA = []; this.secB = []; this.secLen = 0; this.activity = [];
    this.node.port.onmessage = e => this.onFrames(e.data);
    this.state = 'recording';
    this.wakeLock();
    this.levelTimer = setInterval(() => this.emitLevel(), 100);
    this.dispatchEvent(new Event('state'));
  }

  onFrames({ a, b }) {
    if (this.state !== 'recording') return;
    const n = a ? a.length : 0;
    if (!n) return;
    this.bufA.push(a); this.bufB.push(b || new Float32Array(n)); this.bufLen += n;
    this.secA.push(a); this.secB.push(b || new Float32Array(n)); this.secLen += n;
    this.elapsed += n / this.rate;
    if (this.secLen >= this.rate) this.closeSecond();
    if (this.bufLen >= this.chunkSeconds * this.rate) this.flush();
  }

  closeSecond() {
    const ma = rms(concat(this.secA)), mb = rms(concat(this.secB));
    // "them" if the computer audio is clearly active, else "me" if the mic is, else silence.
    this.activity.push(mb > 0.01 && mb > ma * 0.6 ? 'them' : ma > 0.012 ? 'me' : '');
    this.secA = []; this.secB = []; this.secLen = 0;
  }

  flush(final = false) {
    if (!this.bufLen) return;
    if (this.secLen) this.closeSecond();
    const a = concat(this.bufA), b = concat(this.bufB);
    const mixed = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) mixed[i] = Math.max(-1, Math.min(1, a[i] + b[i]));
    const down = resample(mixed, this.rate);
    const level = rms(down);
    const chunk = { startSec: this.chunkStart, durationSec: down.length / TARGET_RATE, wav: encodeWav(down), activity: this.activity.slice(), silent: level < 0.003, final };
    this.chunkStart += chunk.durationSec;
    this.bufA = []; this.bufB = []; this.bufLen = 0; this.activity = [];
    this.dispatchEvent(new CustomEvent('chunk', { detail: chunk }));
  }

  emitLevel() {
    const lvl = an => { if (!an) return 0; const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); return Math.min(1, rms(d) * 6); };
    this.dispatchEvent(new CustomEvent('level', { detail: { mic: lvl(this.micAnalyser), system: lvl(this.sysAnalyser), elapsed: this.elapsed } }));
  }

  pause() { if (this.state !== 'recording') return; this.flush(); this.state = 'paused'; this.dispatchEvent(new Event('state')); }
  resume() { if (this.state !== 'paused') return; this.state = 'recording'; this.dispatchEvent(new Event('state')); }

  async stop() {
    if (this.state === 'idle') return;
    this.state = 'stopping';
    this.flush(true);
    clearInterval(this.levelTimer);
    [this.mic, this.display].forEach(s => s && s.getTracks().forEach(t => t.stop()));
    try { this.node && this.node.disconnect(); await this.ctx.close(); } catch {}
    try { this.lock && (await this.lock.release()); } catch {}
    this.state = 'idle';
    this.dispatchEvent(new Event('state'));
  }

  async wakeLock() {
    try {
      if ('wakeLock' in navigator) {
        this.lock = await navigator.wakeLock.request('screen');
        document.addEventListener('visibilitychange', async () => {
          if (document.visibilityState === 'visible' && this.state === 'recording') { try { this.lock = await navigator.wakeLock.request('screen'); } catch {} }
        });
      }
    } catch {}
  }
}

function concat(list) {
  let n = 0; list.forEach(x => n += x.length);
  const out = new Float32Array(n); let o = 0;
  list.forEach(x => { out.set(x, o); o += x.length; });
  return out;
}

// Turn an uploaded audio/video file into the same 16 kHz chunks the recorder produces.
export async function fileToChunks(file, chunkSeconds = 300, onProgress) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  await ctx.close();
  const ch = decoded.numberOfChannels;
  const mono = new Float32Array(decoded.length);
  for (let c = 0; c < ch; c++) { const d = decoded.getChannelData(c); for (let i = 0; i < d.length; i++) mono[i] += d[i] / ch; }
  const down = resample(mono, decoded.sampleRate);
  const per = chunkSeconds * TARGET_RATE;
  const out = [];
  for (let i = 0, k = 0; i < down.length; i += per, k++) {
    const slice = down.subarray(i, Math.min(down.length, i + per));
    out.push({ startSec: i / TARGET_RATE, durationSec: slice.length / TARGET_RATE, wav: encodeWav(slice), activity: [], silent: rms(slice) < 0.003 });
    onProgress?.(Math.min(1, (i + per) / down.length));
  }
  return { chunks: out, durationSec: down.length / TARGET_RATE };
}
