import { describe, expect, it, vi } from 'vitest';
import { SpeechQueue, type Clip, type SpeechBackend } from '../src/app/natural/scheduler';
import { forecastUtterances } from '../src/app/natural/forecast';
import { GuidanceEngine } from '../src/lane';
import { SCENARIOS } from '../src/sim/scenarios';

const clip: Clip = { pcm: new Float32Array(10), rate: 24000 };
function backend(opts: { muted?: boolean; cached?: string[]; synthMs?: number; playMs?: number }) {
  const log: string[] = [];
  const b: SpeechBackend = {
    cached: async (t) => (opts.cached?.includes(t) ? clip : null),
    synth: (t) => new Promise((r) => setTimeout(() => r(clip), opts.synthMs ?? 100)).then((c) => { log.push(`made:${t}`); return c as Clip; }),
    play: (c) => new Promise((r) => { log.push('play'); setTimeout(() => r(!opts.muted), opts.playMs ?? 50); }),
    fallback: (t) => new Promise((r) => { log.push(`fallback:${t}`); setTimeout(r, opts.playMs ?? 50); }),
    stop: () => log.push('stop'),
  };
  return { b, log };
}
const u = (text: string, priority: 'turn_now' | 'turn' | 'lane' | 'info' = 'turn') => ({ text, priority, key: text });

describe('natural voice scheduling', () => {
  it('plays prepared lines in the natural voice straight away', async () => {
    vi.useFakeTimers();
    const { b, log } = backend({ cached: ['Turn right.'] });
    const q = new SpeechQueue(b);
    q.say(u('Turn right.', 'turn_now'));
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toEqual(['stop', 'play']);
    expect(q.last?.via).toBe('natural');
    vi.useRealTimers();
  });
  it('waits briefly for a fresh line, then speaks it naturally if it was quick enough', async () => {
    vi.useFakeTimers();
    const { b, log } = backend({ synthMs: 900 });
    const q = new SpeechQueue(b);
    q.say(u('In a quarter mile, turn right onto Oak Street.'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toContain('play');
    expect(q.last?.via).toBe('natural');
    vi.useRealTimers();
  });
  it('never lets a turn-now line wait: built-in voice takes it, natural audio is kept', async () => {
    vi.useFakeTimers();
    const { b, log } = backend({ synthMs: 1500 });
    const q = new SpeechQueue(b);
    q.say(u('Make a sharp left.', 'turn_now'));
    await vi.advanceTimersByTimeAsync(300);
    expect(log).toContain('fallback:Make a sharp left.');
    await vi.advanceTimersByTimeAsync(1500);
    expect(log).toContain('made:Make a sharp left.');
    vi.useRealTimers();
  });
  it('uses the built-in voice when the phone refuses to play audio', async () => {
    vi.useFakeTimers();
    const { b, log } = backend({ cached: ['A.'], muted: true });
    new SpeechQueue(b).say(u('A.'));
    await vi.advanceTimersByTimeAsync(100);
    expect(log).toContain('fallback:A.');
    vi.useRealTimers();
  });
  it('a turn-now line cuts in ahead of queued lines', async () => {
    vi.useFakeTimers();
    const { b, log } = backend({ cached: ['A.', 'B.', 'Turn left.'], playMs: 1000 });
    const q = new SpeechQueue(b);
    q.say(u('A.')); q.say(u('B.'));
    await vi.advanceTimersByTimeAsync(10);
    q.say(u('Turn left.', 'turn_now'));
    await vi.advanceTimersByTimeAsync(3000);
    expect(q.last?.text).toBe('Turn left.');
    expect(log.filter((l) => l === 'play').length).toBe(2); // A, then Turn left; B dropped
    vi.useRealTimers();
  });
});

describe('forecast', () => {
  it('predicts the lines a real drive says, before they are said', () => {
    for (const sc of SCENARIOS) {
      const predicted = new Set(forecastUtterances(sc.route, 0, 13.4, { units: 'imperial' }, sc.route.length + 50).map((x) => x.text));
      const g = new GuidanceEngine(sc.route, { units: 'imperial' });
      const said: string[] = [];
      for (let t = 0, pos = 0; pos <= sc.route.length; t++, pos += 13.4) for (const x of g.update(pos, 13.4, t * 1000).say) said.push(x.text);
      const hit = said.filter((s) => predicted.has(s)).length;
      expect(hit / said.length, sc.id).toBe(1);
    }
  });
});
