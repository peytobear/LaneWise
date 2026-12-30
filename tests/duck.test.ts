import { describe, expect, it, vi } from 'vitest';
import { Ducker } from '../src/app/duck';

function setup() {
  const log: string[] = [];
  const d = new Ducker({ duck: async () => { log.push('down'); }, unduck: async () => { log.push('up'); } }, 400);
  return { d, log };
}
const speech = (ms: number) => () => new Promise<void>((r) => setTimeout(r, ms));

describe('music ducking', () => {
  it('lowers music before speaking and restores it after a quiet gap', async () => {
    vi.useFakeTimers();
    const { d, log } = setup();
    const done = d.around(speech(1000));
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(['down']);
    await vi.advanceTimersByTimeAsync(1000); await done;
    expect(log).toEqual(['down']); // not yet: waiting for the gap
    await vi.advanceTimersByTimeAsync(400);
    expect(log).toEqual(['down', 'up']);
    vi.useRealTimers();
  });
  it('keeps music down across back-to-back prompts', async () => {
    vi.useFakeTimers();
    const { d, log } = setup();
    void d.around(speech(800));
    await vi.advanceTimersByTimeAsync(900); // first ends, second starts inside the gap
    void d.around(speech(800));
    await vi.advanceTimersByTimeAsync(800 + 400);
    expect(log).toEqual(['down', 'up']);
    vi.useRealTimers();
  });
  it('restores music even if speaking fails', async () => {
    vi.useFakeTimers();
    const { d, log } = setup();
    await d.around(() => Promise.reject(new Error('tts')));
    await vi.advanceTimersByTimeAsync(400);
    expect(log).toEqual(['down', 'up']);
    vi.useRealTimers();
  });
});
