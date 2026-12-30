// Navigation session: progress tracking, off-route detection and calm rerouting.
import { describe, expect, it, vi } from 'vitest';
import { NavSession } from '../src/app/nav';
import { destination, type LonLat } from '../src/geo/geo';
import { SCENARIOS } from '../src/sim/scenarios';
import { scenarioToRoute } from '../src/sim/synthetic';
import { Line } from '../src/geo/geo';
import type { NavRoute, RoutingProvider } from '../src/providers/types';
import type { Utterance } from '../src/lane/guidance';

const route = scenarioToRoute(SCENARIOS[0]!);
const line = new Line(route.coords);
const opts = { units: 'imperial' as const, carpool: false, warnFactor: 1, quickTurnGap: 600, avoidTolls: false, avoidHighways: false };

function setup(provider: RoutingProvider | null) {
  const said: Utterance[] = [];
  const updates: { offRoute: boolean; pos: number }[] = [];
  const rerouted: NavRoute[] = [];
  const s = new NavSession(route, route.coords[route.coords.length - 1]!, opts, provider, {
    onUpdate: (u) => updates.push({ offRoute: u.offRoute, pos: u.state.pos }),
    onSay: (u) => said.push(u),
    onRerouted: (r) => rerouted.push(r),
  });
  return { s, said, updates, rerouted };
}

describe('NavSession', () => {
  it('tracks progress along the route from GPS fixes, ignoring small jitter', () => {
    const { s, updates } = setup(null);
    for (let d = 0, t = 0; d < 1000; d += 13, t += 1000) {
      const { p, heading } = line.at(d);
      const jitter = destination(p, heading + 90, (t / 1000) % 2 ? 6 : -6); // ±6 m sideways
      s.handleFix({ coord: jitter, heading, speed: 13, accuracy: 8, time: t });
    }
    const last = updates[updates.length - 1]!;
    expect(Math.abs(last.pos - 988)).toBeLessThan(15);
    expect(updates.some((u) => u.offRoute)).toBe(false);
  });

  it('declares off-route only after several fixes, then reroutes once and says so once', async () => {
    const provider: RoutingProvider = { name: 'fake', attribution: '', route: vi.fn(async () => [route]) };
    const { s, said, updates, rerouted } = setup(provider);
    let t = 0;
    for (let d = 0; d < 1700; d += 13, t += 1000) {
      const { p, heading } = line.at(d);
      s.handleFix({ coord: p, heading, speed: 13, accuracy: 5, time: t });
    }
    // Missed the right turn at Main Street: keep driving east (straight on).
    const turnAt = line.at(SCENARIOS[0]!.route.approaches[2]!.distance);
    for (let k = 1; k <= 8; k++, t += 1000) {
      const p: LonLat = destination(turnAt.p, 90, k * 13);
      s.handleFix({ coord: p, heading: 90, speed: 13, accuracy: 5, time: t });
    }
    await new Promise((r) => setTimeout(r, 0));
    const firstOff = updates.findIndex((u) => u.offRoute);
    expect(firstOff).toBeGreaterThan(0);
    expect(provider.route).toHaveBeenCalledTimes(1);
    expect(rerouted).toHaveLength(1);
    expect(said.filter((u) => u.text === 'Rerouting.')).toHaveLength(1);
    // No lane or turn chatter while off route.
    const afterOff = said.slice(said.findIndex((u) => u.text === 'Rerouting.') + 1);
    expect(afterOff.every((u) => !/lane/i.test(u.text))).toBe(true);
  });
});
