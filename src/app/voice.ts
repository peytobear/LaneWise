// Spoken guidance through the browser's speech engine.
// Web apps can only use the voices the browser offers. The most natural ones are:
//   Windows: Edge's "Natural" voices (Aria, Jenny, Guy…) or Chrome's "Google US English"
//   Android: Google's own speech engine (the one Google Maps uses)
//   iPhone/Mac: "Enhanced" / "Premium" voices (download them in Settings). Siri's own voice
//   is not available to web pages.
// In the iPhone app, speech goes through iOS's own engine (AVSpeechSynthesizer), which can use
// downloaded Enhanced/Premium voices and keeps talking with the screen locked.
// We rank what's installed and pick the best; the user can override it in Settings.
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import type { Utterance } from '../lane/guidance';
import { isNativeApp } from './native';
import { Ducker, nativeDuck } from './duck';
import type { NaturalVoice } from './natural/natural';
import { SpeechQueue } from './natural/scheduler';

/** iPhone app: music is lowered only while a prompt is spoken. */
const ducker = new Ducker(nativeDuck);

export const TEST_LINE = 'In a quarter mile, turn right onto Main Street. Use the right lane.';

export interface VoiceOption { name: string; lang: string; score: number; label: string }

/** iOS voice ids say the quality: com.apple.voice.premium.en-US.Ava, …enhanced…, …compact… */
function appleQuality(uri = ''): 'Premium' | 'Enhanced' | '' {
  return /\.premium\./i.test(uri) ? 'Premium' : /\.enhanced\./i.test(uri) ? 'Enhanced' : '';
}

export function scoreVoice(v: { name: string; lang: string; voiceURI?: string }, preferredLang = 'en-US'): number {
  const q = appleQuality(v.voiceURI);
  const n = (v.name + (q ? ` (${q})` : '') + (/siri/i.test(v.voiceURI ?? '') ? ' siri' : '')).toLowerCase();
  const lang = v.lang.replace('_', '-').toLowerCase();
  if (!lang.startsWith('en')) return -1000;
  let s = 0;
  if (lang === preferredLang.toLowerCase()) s += 30; else if (lang === 'en-us') s += 20; else s += 10;
  if (/natural|neural|wavenet|studio/.test(n)) s += 60; // Edge/Azure neural voices
  if (/\b(aria|jenny|ava|guy|andrew|emma)\b.*natural/.test(n)) s += 5; // assistant-style neural voices
  if (/\bana\b.*natural/.test(n)) s -= 10; // a child's voice
  if (/premium/.test(n)) s += 55; // Apple premium
  if (/enhanced/.test(n)) s += 45; // Apple enhanced
  if (/siri/.test(n)) s += 55;
  if (/^google/.test(n)) s += 45; // Chrome's Google voices (same family as Google Maps)
  if (/\b(ava|zoe|evan|nathan|joelle|noelle|allison|susan|tom|samantha|karen|daniel|moira|serena)\b/.test(n) && !/microsoft/.test(n)) s += 15; // decent Apple voices
  if (/english.*(united states|us)/.test(n) && !/microsoft|google/.test(n)) s += 25; // Android Google TTS voices
  if (/microsoft (david|zira|mark|hazel|george|susan)\b/.test(n) && !/natural/.test(n)) s -= 25; // old Windows voices: robotic
  if (/espeak|\b(fred|albert|bad news|bahh|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|kathy|princess)\b/.test(n)) s -= 80;
  return s;
}

interface VoiceInfo { name: string; lang: string; voiceURI: string; local: boolean; index: number; web?: SpeechSynthesisVoice }

export class Voice {
  enabled = true;
  /** Voice name chosen in Settings; '' = automatic (best available). */
  preferred = '';
  private voice: VoiceInfo | null = null;
  private list: VoiceInfo[] = [];
  private readonly synth = !isNativeApp && typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
  onVoicesChanged: (() => void) | null = null;
  /** The downloaded AI voice, when turned on in Settings (web app). */
  private natural: NaturalVoice | null = null;
  private queue: SpeechQueue | null = null;

  useNatural(n: NaturalVoice | null) {
    this.queue?.stop();
    this.natural = n;
    this.queue = n ? new SpeechQueue({
      cached: (t) => n.cached(t),
      synth: (t, waitMs) => n.synthWithin(t, waitMs),
      play: (c) => n.play(c),
      fallback: (t) => this.speakBuiltin(t),
      stop: () => { n.stop(); this.synth?.cancel(); },
    }) : null;
  }
  private get naturalOn() { return !isNativeApp && !!this.natural?.ready && !!this.queue; }
  /** How the last line was spoken (for Settings). */
  get lastSpoken() { return this.queue?.last ?? null; }

  /** Built-in voice, resolving when it finishes (with a time limit: iOS can skip "end"). */
  private speakBuiltin(text: string): Promise<void> {
    const synth = this.synth;
    if (!synth) return Promise.resolve();
    return new Promise((resolve) => {
      const s = new SpeechSynthesisUtterance(text);
      if (this.voice?.web) { s.voice = this.voice.web; s.lang = this.voice.lang; }
      s.rate = this.voice && scoreVoice(this.voice) >= 70 ? 1 : 0.95;
      const done = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(done, 1500 + text.length * 90);
      s.onend = done; s.onerror = done;
      synth.speak(s);
    });
  }

  constructor() {
    this.load();
    this.synth?.addEventListener?.('voiceschanged', () => this.load());
    // iOS Safari often fills the voice list late and may never fire voiceschanged: re-read on return.
    if (this.synth) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.load(); });
  }

  get available() { return isNativeApp || !!this.synth; }

  private load() {
    if (isNativeApp) {
      TextToSpeech.getSupportedVoices().then(({ voices }) => {
        this.list = voices.map((x, index) => ({ name: x.name, lang: x.lang, voiceURI: x.voiceURI, local: true, index }));
        this.pick(); this.onVoicesChanged?.();
      }).catch(() => {});
      return;
    }
    this.list = (this.synth?.getVoices() ?? []).map((x, index) => ({ name: x.name, lang: x.lang, voiceURI: x.voiceURI, local: x.localService, index, web: x }));
    this.pick(); this.onVoicesChanged?.();
  }

  /** English voices, best first, for the Settings picker. */
  options(): VoiceOption[] {
    const lang = navigator.language || 'en-US';
    return this.list
      .map((v) => {
        const q = appleQuality(v.voiceURI);
        return {
          name: v.name, lang: v.lang, score: scoreVoice(v, lang),
          label: `${v.name.replace(/^Microsoft /, '').replace(/ - English.*$/, '')}${q ? ` (${q})` : ''} (${v.lang})${v.local ? '' : ' · online'}`,
        };
      })
      .filter((o) => o.score > -1000)
      .sort((a, b) => b.score - a.score);
  }

  get currentName() { return this.voice?.name ?? ''; }
  get currentScore() { return this.voice ? scoreVoice(this.voice) : -1000; }

  pick() {
    const lang = navigator.language || 'en-US';
    const chosen = this.preferred ? this.list.find((v) => v.name === this.preferred) : undefined;
    this.voice = chosen ?? [...this.list].sort((a, b) => scoreVoice(b, lang) - scoreVoice(a, lang)).find((v) => scoreVoice(v, lang) > -1000) ?? null;
  }

  /** Browsers on phones only allow speech after a tap: call this from the Start button. */
  unlock() {
    this.natural?.unlock();
    if (!this.synth) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  say(u: Utterance) {
    if (!this.enabled) return;
    if (this.naturalOn) { this.queue!.say(u); return; }
    // A "turn now" call can't wait behind a lane tip; anything else queues.
    const flush = u.priority === 'turn_now';
    // Natural voices sound best at their own pace; older voices a touch slower.
    const rate = this.voice && scoreVoice(this.voice) >= 70 ? 1 : 0.95;
    if (isNativeApp) {
      void ducker.around(() => TextToSpeech.speak({
        text: u.text, lang: this.voice?.lang ?? 'en-US', rate, pitch: 1, volume: 1,
        voice: this.voice?.index ?? -1, queueStrategy: flush ? 0 : 1, category: 'playback',
      }));
      return;
    }
    if (!this.synth) return;
    if (flush) this.synth.cancel();
    const s = new SpeechSynthesisUtterance(u.text);
    if (this.voice?.web) { s.voice = this.voice.web; s.lang = this.voice.lang; }
    s.rate = rate;
    s.pitch = 1;
    this.synth.speak(s);
  }

  /** Sample line for the Settings "Test voice" button. */
  test() {
    this.stop();
    if (this.naturalOn) { // no time limit for the sample: let the natural voice finish making it
      const n = this.natural!;
      void n.synth(TEST_LINE, true).then(async (c) => c && (await n.play(c)) ? undefined : this.speakBuiltin(TEST_LINE));
      return;
    }
    const was = this.enabled;
    this.enabled = true;
    this.say({ text: TEST_LINE, priority: 'turn', key: 'test' });
    this.enabled = was;
  }

  stop() {
    this.queue?.stop();
    if (isNativeApp) TextToSpeech.stop().catch(() => {}).finally(() => ducker.restore());
    else this.synth?.cancel();
  }
}
