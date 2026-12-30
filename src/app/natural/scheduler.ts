// Plays guidance in the natural voice without ever letting it make a direction late.
// Each line plays in order. If its audio is already prepared it plays at once; otherwise it
// waits a short, priority-dependent time if the voice can finish it by then; if not, the line
// is spoken by the built-in voice instead.
// A "turn now" line cuts in: it stops whatever is playing and goes first.
import type { Utterance } from '../../lane/guidance';

export interface Clip { pcm: Float32Array; rate: number }
export interface SpeechBackend {
  cached(text: string): Promise<Clip | null>;
  /** Make the audio, or give null straight away if it can't be ready within `waitMs`. */
  synth(text: string, waitMs: number): Promise<Clip | null>;
  /** False if audio couldn't start; the line is then spoken by the fallback. */
  play(clip: Clip): Promise<boolean>;
  fallback(text: string): Promise<void>;
  stop(): void;
}

/** How long a line may wait for the natural voice before the built-in voice takes it (ms). */
export const WAIT_MS: Record<Utterance['priority'], number> = { turn_now: 250, turn: 2500, lane: 2000, info: 1200 };

export class SpeechQueue {
  private queue: Utterance[] = [];
  private running = false;
  private epoch = 0;
  /** For tests and the Settings status line: how the last line was spoken. */
  last: { text: string; via: 'natural' | 'fallback' } | null = null;

  constructor(private backend: SpeechBackend, private wait = WAIT_MS) {}

  say(u: Utterance) {
    if (u.priority === 'turn_now') { this.stop(); this.queue.unshift(u); } else this.queue.push(u);
    void this.run();
  }

  stop() {
    this.epoch++;
    this.queue = [];
    this.backend.stop();
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const epoch = this.epoch;
        const u = this.queue.shift()!;
        let clip = await this.backend.cached(u.text).catch(() => null);
        if (!clip) {
          const made = this.backend.synth(u.text, this.wait[u.priority]).catch(() => null);
          clip = await Promise.race([made, new Promise<null>((r) => setTimeout(() => r(null), this.wait[u.priority]))]);
        }
        if (epoch !== this.epoch) continue; // stopped or cut in while waiting
        if (clip) {
          this.last = { text: u.text, via: 'natural' };
          if (await this.backend.play(clip).catch(() => false)) continue;
          if (epoch !== this.epoch) continue;
        }
        { this.last = { text: u.text, via: 'fallback' }; await this.backend.fallback(u.text); }
      }
    } finally {
      this.running = false;
    }
  }
}
