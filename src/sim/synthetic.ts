// Draw a synthetic scenario as a route on a blank canvas, so the simulator and map can play it.
// Placed near 0°N 0°E on an empty background: no real streets to confuse with the made-up names.
import { destination, type LonLat } from '../geo/geo';
import type { NavRoute, NavStep } from '../providers/types';
import type { Movement } from '../lane/types';
import type { Scenario } from './scenarios';

const TURN: Record<Movement, number> = {
  uturn: 180, sharp_left: -135, left: -90, slight_left: -35, straight: 0, slight_right: 35, right: 90, sharp_right: 135,
};

export function scenarioToRoute(sc: Scenario): NavRoute {
  const aps = sc.route.approaches;
  const coords: LonLat[] = [[0, 0]];
  const approachCoords: LonLat[] = [];
  let heading = 90; // east
  let at = 0;
  let p: LonLat = [0, 0];
  const steps: NavStep[] = [{ distance: 0, instruction: 'Start', name: '', type: 'depart' }];
  for (const a of aps) {
    const seg = a.distance - at;
    for (let d = 20; d < seg; d += 20) coords.push(destination(p, heading, d));
    p = destination(p, heading, seg);
    coords.push(p);
    approachCoords.push(p);
    at = a.distance;
    if (a.isManeuver) {
      heading = (heading + TURN[a.movement] + 360) % 360;
      steps.push({ distance: a.distance, instruction: '', name: a.name, type: 'turn', modifier: a.movement.replace('_', ' ') });
    }
  }
  const end = destination(p, heading, sc.route.length - at);
  for (let d = 20; d < sc.route.length - at; d += 20) coords.push(destination(p, heading, d));
  coords.push(end);
  steps.push({ distance: sc.route.length, instruction: 'Arrive', name: '', type: 'arrive' });
  const duration = aps.reduce((s, a, i) => s + (a.distance - (aps[i - 1]?.distance ?? 0)) / a.speed, 0) + (sc.route.length - at) / 13.4;
  return {
    id: `demo-${sc.id}`, provider: 'demo', coords, length: sc.route.length, duration, durationHasTraffic: false,
    summary: sc.title, steps, approachCoords, model: sc.route,
    enrichment: { signals: true, crossStreets: true, laneAccess: true },
  };
}
