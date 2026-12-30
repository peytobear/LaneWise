// The natural (AI) voice: downloads and runs the Kokoro model in a worker, keeps every line
// it makes in the browser's cache (so routes you drive often are instant, even offline), and
// plays the audio. Guidance timing rules live in scheduler.ts; this is the engine.
import wasmUrl from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import mjsUrl from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs?url';
import type { Clip } from './scheduler';
import { STOCK_PHRASES, type Upcoming } from './forecast';

export type NaturalStatus = 'off' | 'downloading' | 'loading' | 'ready' | 'failed';

/** Kokoro voices on offer (the best-rated English ones). */
export const NATURAL_VOICES: { id: string; label: string }[] = [
  { id: 'af_heart', label: 'Heart (US, female)' },
  { id: 'af_bella', label: 'Bella (US, female)' },
  { id: 'am_michael', label: 'Michael (US, male)' },
  { id: 'am_fenrir', label: 'Fenrir (US, male)' },
  { id: 'bf_emma', label: 'Emma (UK, female)' },
  { id: 'bm_george', label: 'George (UK, male)' },
];

const CLIP_CACHE = 'lanewise-voice-v1';
const MAX_CLIPS = 500;
/** Set while the model loads: if the app dies mid-load (out of memory), we notice next time. */
const LOADING_FLAG = 'lanewise.natural.loading';

export class NaturalVoice {
  status: NaturalStatus = 'off';
  progress = 0; // 0–1 while downloading
  error = '';
  voiceId = 'af_heart';
  onStatus: (() => void) | null = null;

  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (c: Clip | null) => void; text: string; voice: string }>();
  private making = new Map<string, Promise<Clip | null>>(); // key → in-flight generation
  private memory = new Map<string, Clip>();
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  /** Lines to prepare, nearest first. Fed to the worker one at a time so it can be re-ordered. */
  private wanted: { text: string; at: number }[] = [];
  /** Measured speed of this phone, ms of work per character of text. */
  private msPerChar = 110;
  private preparing = false;
  private playToken = 0;
  private cache: Promise<Cache | null> = typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(CLIP_CACHE).catch(() => null);

  /** True if the last attempt to load the model never finished (the app was killed). */
  static crashedLastTime(): boolean { return localStorage.getItem(LOADING_FLAG) !== null; }
  static clearCrashFlag() { localStorage.removeItem(LOADING_FLAG); }

  get ready() { return this.status === 'ready'; }

  constructor() {
    // Leaving the app while it loads is not a crash.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') NaturalVoice.clearCrashFlag(); });
  }

  enable() {
    if (this.worker) return;
    this.progress = 0;
    this.set('downloading');
    this.worker = new Worker(new URL('./ttsWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.onMessage(e.data);
    this.worker.onerror = (e) => { this.fail(e.message || 'The voice engine stopped.'); };
    this.worker.postMessage({ type: 'init', wasmPaths: { mjs: new URL(mjsUrl, location.href).href, wasm: new URL(wasmUrl, location.href).href } });
  }

  disable() {
    this.worker?.terminate(); this.worker = null;
    for (const p of this.pending.values()) p.resolve(null);
    this.pending.clear(); this.making.clear();
    this.wanted = [];
    this.stop();
    NaturalVoice.clearCrashFlag();
    this.set('off');
  }

  /** Remove the downloaded model and saved lines from this phone. */
  async forget() {
    this.disable();
    if (typeof caches === 'undefined') return;
    for (const k of await caches.keys()) if (k === CLIP_CACHE || k === 'transformers-cache' || k === 'kokoro-voices') await caches.delete(k);
    this.memory.clear();
    this.cache = caches.open(CLIP_CACHE).catch(() => null);
  }

  setVoice(id: string) {
    if (id === this.voiceId) return;
    this.voiceId = id;
    void this.prepareNext();
  }

  /** Must run inside a tap (iPhone only allows audio after one). */
  unlock() {
    try {
      if (!this.ctx) {
        // Play alongside music rather than stopping it (Safari 17+; ignored elsewhere).
        const nav = navigator as Navigator & { audioSession?: { type: string } };
        if (nav.audioSession) nav.audioSession.type = 'transient';
        this.ctx = new AudioContext();
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void this.ctx?.resume(); });
      }
      void this.ctx.resume();
      const b = this.ctx.createBuffer(1, 1, 22050), s = this.ctx.createBufferSource(); // silent tick
      s.buffer = b; s.connect(this.ctx.destination); s.start();
    } catch { /* no Web Audio: built-in voice only */ }
  }

  // ---- clips --------------------------------------------------------------------------------
  private key(text: string, voice = this.voiceId) { return `${voice}|${text}`; }
  private url(k: string) { return `https://lanewise.voice/${encodeURIComponent(k)}`; }

  async cached(text: string): Promise<Clip | null> {
    const k = this.key(text);
    const m = this.memory.get(k);
    if (m) return m;
    const c = await this.cache;
    const r = await c?.match(this.url(k));
    if (!r) return null;
    const rate = Number(r.headers.get('x-rate')) || 24000;
    const clip = { pcm: new Float32Array(await r.arrayBuffer()), rate };
    this.memory.set(k, clip);
    return clip;
  }

  /** Make (or reuse) the audio for a line. `urgent` lines jump the worker's queue. */
  synth(text: string, urgent = true): Promise<Clip | null> {
    const k = this.key(text);
    const inflight = this.making.get(k);
    if (inflight) return inflight;
    if (!this.worker || this.status === 'failed') return Promise.resolve(null);
    const p = (async () => {
      if (await this.cached(text)) return this.cached(text);
      const id = this.nextId++;
      const clip = await new Promise<Clip | null>((resolve) => {
        const t0 = performance.now(), alone = this.pending.size === 0;
        this.pending.set(id, { text, voice: this.voiceId, resolve: (c) => {
          if (c && alone) this.msPerChar = this.msPerChar * 0.6 + (Math.max(0, performance.now() - t0 - 500) / text.length) * 0.4;
          resolve(c);
        } });
        this.worker!.postMessage({ type: 'gen', id, text, voice: this.voiceId, urgent });
      });
      return clip;
    })().finally(() => this.making.delete(k));
    this.making.set(k, p);
    return p;
  }

  private estimate(text: string) { return 500 + text.length * this.msPerChar; }

  /** For a line needed now: only worth making if it's under way or can finish in time. */
  synthWithin(text: string, waitMs: number): Promise<Clip | null> {
    const inflight = this.making.get(this.key(text));
    if (inflight) return inflight;
    if (this.pending.size || this.estimate(text) > waitMs) return Promise.resolve(null);
    return this.synth(text, true);
  }

  /**
   * Prepare these lines in the background, nearest first. Each call replaces the last list, so
   * after a reroute the old road's lines are dropped. Stock phrases follow when there's time.
   */
  prefetch(lines: Upcoming[], moving = true) {
    const now = performance.now();
    // Not driving yet: no deadlines, just nearest first.
    this.wanted = lines.map((l) => ({ text: l.text, at: moving ? now + l.inSec * 1000 : Infinity }));
    void this.prepareNext();
  }

  private async prepareNext() {
    if (!this.ready || this.preparing) return;
    this.preparing = true;
    const worker = this.worker;
    try {
      const failed = new Set<string>();
      while (this.ready && this.worker === worker) {
        let next: string | null = null;
        const now = performance.now();
        // Skip lines that will be said before they could be finished: making them anyway
        // would make the following ones late too.
        const inTime = this.wanted.filter((w) => now + this.estimate(w.text) < w.at).map((w) => w.text);
        for (const t of [...inTime, ...STOCK_PHRASES]) {
          if (!failed.has(this.key(t)) && !(await this.cached(t))) { next = t; break; }
        }
        if (next === null) { NaturalVoice.clearCrashFlag(); break; } // everything is prepared
        const k = this.key(next);
        if (!(await this.synth(next, false))) failed.add(k);
      }
    } finally {
      this.preparing = false;
    }
  }

  private async store(text: string, voice: string, clip: Clip) {
    const k = this.key(text, voice);
    this.memory.set(k, clip);
    if (this.memory.size > 120) this.memory.delete(this.memory.keys().next().value!);
    const c = await this.cache;
    if (!c) return;
    await c.put(this.url(k), new Response(clip.pcm.slice().buffer, { headers: { 'content-type': 'application/octet-stream', 'x-rate': String(clip.rate) } }));
    const keys = await c.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_CLIPS))) if (!STOCK_PHRASES.some((s) => old.url.endsWith(encodeURIComponent(`|${s}`)))) await c.delete(old);
  }

  // ---- playback -----------------------------------------------------------------------------
  /** Resolves false if the phone won't play audio right now (the built-in voice then says it). */
  async play(clip: Clip): Promise<boolean> {
    const ctx = this.ctx;
    if (!ctx) return false;
    const token = ++this.playToken;
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
      if (token !== this.playToken) return true; // cut off while waking up
      if ((ctx.state as string) !== 'running') return false;
    }
    return new Promise((resolve) => {
      const buf = ctx.createBuffer(1, clip.pcm.length, clip.rate);
      buf.copyToChannel(clip.pcm as Float32Array<ArrayBuffer>, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf; src.connect(ctx.destination);
      const done = () => { clearTimeout(timer); if (this.source === src) this.source = null; resolve(true); };
      // "ended" never comes if a phone call suspends audio: don't hold up later directions.
      const timer = setTimeout(done, buf.duration * 1000 + 1500);
      src.onended = done;
      this.source = src;
      src.start();
    });
  }

  stop() {
    this.playToken++;
    try { this.source?.stop(); } catch { /* already stopped */ }
    this.source = null;
  }

  // ---- worker messages --------------------------------------------------------------------
  private onMessage(m: { type: string; [k: string]: unknown }) {
    if (m.type === 'progress') {
      const total = Number(m.total) || 0;
      this.progress = total ? Number(m.loaded) / total : 0;
      if (this.progress >= 0.999 && this.status === 'downloading') {
        localStorage.setItem(LOADING_FLAG, String(Date.now())); // the memory-hungry part starts here
        this.set('loading');
      } else this.onStatus?.();
    } else if (m.type === 'ready') {
      this.set('ready'); // the flag stays until the first line is made: that needs memory too
      void this.prepareNext();
    } else if (m.type === 'failed') {
      this.fail(String(m.error));
    } else if (m.type === 'audio' || m.type === 'genFailed') {
      NaturalVoice.clearCrashFlag();
      const p = this.pending.get(Number(m.id));
      if (!p) return;
      this.pending.delete(Number(m.id));
      if (m.type === 'audio') {
        const clip = { pcm: m.pcm as Float32Array, rate: Number(m.rate) };
        void this.store(p.text, p.voice, clip);
        p.resolve(p.voice === this.voiceId ? clip : null);
      } else p.resolve(null);
    }
  }

  private fail(msg: string) {
    NaturalVoice.clearCrashFlag();
    this.error = msg;
    this.worker?.terminate(); this.worker = null;
    for (const p of this.pending.values()) p.resolve(null);
    this.pending.clear();
    this.set('failed');
  }

  private set(s: NaturalStatus) { this.status = s; this.onStatus?.(); }
}
