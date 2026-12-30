// What LaneWise is going to say next on this route, so the natural voice can prepare it
// before it's needed. Runs a fresh copy of the same guidance engine ahead of the car.
import { GuidanceEngine, type GuidanceOptions } from '../../lane/guidance';
import type { RouteModel } from '../../lane/types';

/** Short lines that can come at any moment (no street names): prepared once, kept forever. */
export const STOCK_PHRASES = [
  'Rerouting.', 'You have arrived.',
  'Turn right.', 'Turn left.', 'Keep right.', 'Keep left.',
  'Make a sharp right.', 'Make a sharp left.', 'Make a U-turn.', 'Continue.',
  'In a quarter mile, turn right onto Main Street. Use the right lane.', // Settings "Test"
];

/**
 * The utterances the engine would produce over the next `horizon` metres, in order, assuming
 * the current speed. Distances in the wording are rounded ("in a quarter mile"), so the real
 * drive usually produces exactly these sentences; anything else falls back gracefully.
 */
export interface Upcoming { text: string; /** Seconds until it's said. */ inSec: number }

export function forecastUtterances(route: RouteModel, from: number, speed: number, opts: Partial<GuidanceOptions>, horizon = 4000): Upcoming[] {
  const out: Upcoming[] = [];
  const seen = new Set<string>();
  // Two speeds: as now, and a bit quicker (time-based thresholds shift with speed).
  for (const v of [Math.max(speed, 8), Math.max(speed, 8) * 1.4]) {
    const g = new GuidanceEngine(route, opts);
    const end = Math.min(route.length + 30, from + horizon);
    for (let pos = from, t = 0; pos <= end; pos += v, t += 1000) {
      for (const u of g.update(pos, v, t).say) if (!seen.has(u.text)) { seen.add(u.text); out.push({ text: u.text, inSec: t / 1000 }); }
    }
  }
  return out.sort((a, b) => a.inSec - b.inSec);
}
