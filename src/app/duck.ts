// Keeps other apps' music lowered while LaneWise is talking, and brings it back afterwards.
// Several prompts in a row count as one stretch of talking, so the music doesn't pump up and
// down between them: it comes back up only after a short quiet gap.
import { registerPlugin } from '@capacitor/core';

export interface DuckBackend { duck(): Promise<void>; unduck(): Promise<void> }

export class Ducker {
  private talking = 0;
  private release: ReturnType<typeof setTimeout> | null = null;
  private ducked = false;
  constructor(private backend: DuckBackend, private gapMs = 400) {}

  /** Wrap one utterance: music goes down before it starts, and up after the last one ends. */
  async around<T>(speak: () => Promise<T>): Promise<T | undefined> {
    this.talking++;
    if (this.release) { clearTimeout(this.release); this.release = null; }
    if (!this.ducked) {
      this.ducked = true;
      await this.backend.duck().catch(() => {});
    }
    try { return await speak(); } catch { return undefined; } finally {
      this.talking = Math.max(0, this.talking - 1);
      if (this.talking === 0) this.release = setTimeout(() => this.restore(), this.gapMs);
    }
  }

  /** Bring the music back now (speech stopped, drive ended). */
  restore() {
    if (this.release) { clearTimeout(this.release); this.release = null; }
    if (!this.ducked || this.talking > 0) return;
    this.ducked = false;
    this.backend.unduck().catch(() => {});
  }
}

/** Native iPhone app only: the AudioDuck plugin lives in ios/App/App/AppDelegate.swift. */
export const nativeDuck = registerPlugin<DuckBackend>('AudioDuck');
