// Instant captions from the browser's built-in speech recognition (mic only), shown in grey
// until Gemini's more accurate transcript for that stretch arrives.
export function livePreviewSupported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }

export class LivePreview extends EventTarget {
  constructor(lang) { super(); this.lang = lang; this.active = false; this.phrases = []; this.interim = ''; }
  start(getElapsed) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return false;
    this.getElapsed = getElapsed;
    this.active = true;
    this.failures = 0;
    this.spawn(SR);
    return true;
  }
  spawn(SR) {
    const r = new SR();
    r.continuous = true; r.interimResults = true;
    if (this.lang && this.lang !== 'auto') r.lang = this.lang;
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) this.phrases.push({ t: this.getElapsed(), text: res[0].transcript.trim() });
        else interim += res[0].transcript;
      }
      this.interim = interim.trim();
      this.dispatchEvent(new Event('update'));
    };
    r.onerror = e => { if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) { this.failures = 99; } };
    r.onend = () => { if (this.active && this.failures++ < 50) setTimeout(() => this.active && this.spawn(SR), 250); };
    try { r.start(); this.rec = r; } catch { this.active = false; }
  }
  // Drop captions that Gemini has now transcribed.
  trimBefore(sec) { this.phrases = this.phrases.filter(p => p.t > sec); this.dispatchEvent(new Event('update')); }
  stop() { this.active = false; try { this.rec && this.rec.stop(); } catch {} this.phrases = []; this.interim = ''; this.dispatchEvent(new Event('update')); }
}
