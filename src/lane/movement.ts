import type { Approach, Lane, Movement, PlannerOptions, Turn } from './types';

const ANGLE: Record<Movement, number> = {
  uturn: -180, sharp_left: -135, left: -90, slight_left: -40, straight: 0,
  slight_right: 40, right: 90, sharp_right: 135,
};

export function isTurnMarking(t: Turn): t is Movement {
  return t !== 'none' && t !== 'merge_to_left' && t !== 'merge_to_right';
}

/** Lane ends before the stop line (merge marking). */
export function laneEnds(lane: Lane): 'left' | 'right' | null {
  if (lane.turns.includes('merge_to_left')) return 'left';
  if (lane.turns.includes('merge_to_right')) return 'right';
  return null;
}

export function accessOk(lane: Lane, opts: Pick<PlannerOptions, 'carpool'>): boolean {
  const a = lane.access ?? 'general';
  return a === 'general' || (a === 'hov' && opts.carpool);
}

/** Classify a turn angle in degrees (-180..180, right positive) as a movement. */
export function movementFromAngle(deg: number): Movement {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  const abs = Math.abs(a);
  if (abs < 20) return 'straight';
  if (abs > 165) return 'uturn';
  const side = a > 0 ? 'right' : 'left';
  if (abs < 60) return side === 'right' ? 'slight_right' : 'slight_left';
  if (abs < 125) return side;
  return side === 'right' ? 'sharp_right' : 'sharp_left';
}

/**
 * Which lanes of an approach can make the route's movement, judged from painted markings.
 * Rules (OSM turn:lanes semantics):
 *  - A lane marked with the movement itself allows it.
 *  - If no lane is marked with it, the nearest marked movement on the same side stands in
 *    (a "slight right" road is usually served by the "right" or "straight" arrows).
 *  - 'none' (unmarked) means straight, and also allows a turn from the outermost lane on
 *    that side when no lane is marked for that turn.
 */
export function markingAllows(lanes: Lane[], movement: Movement): boolean[] {
  const target = ANGLE[movement];
  const marked = (l: Lane) => l.turns.filter(isTurnMarking);
  const all = new Set<Movement>();
  for (const l of lanes) for (const t of marked(l)) all.add(t);
  if (lanes.some((l) => l.turns.includes('none'))) all.add('straight');

  // Closest marked movement to what we need, same side preferred (never across).
  let best: Movement | null = null;
  let bestD = Infinity;
  for (const m of all) {
    const a = ANGLE[m];
    const crosses = target !== 0 && a !== 0 && Math.sign(a) !== Math.sign(target);
    const d = Math.abs(a - target) + (crosses ? 1000 : 0);
    if (d < bestD) { bestD = d; best = m; }
  }
  // Going straight where only bear-left/bear-right arrows are painted (the lanes split
  // further on): every bear lane keeps you going, on both sides.
  if (target === 0 && !all.has('straight') && (all.has('slight_left') || all.has('slight_right'))) {
    return lanes.map((l) => !laneEnds(l) && l.turns.some((t) => t === 'slight_left' || t === 'slight_right'));
  }
  // Too far off (e.g. need right, only straight/left painted) -> the turn isn't painted at all.
  const unmarkedTurn = best === null || bestD > 60;

  return lanes.map((l, i) => {
    if (laneEnds(l)) return false;
    const ms = marked(l);
    const isNone = l.turns.length === 0 || l.turns.includes('none');
    if (!unmarkedTurn) {
      if (ms.includes(best!)) return true;
      return isNone && best === 'straight';
    }
    // The movement isn't painted anywhere: only an unmarked lane on the correct edge may make it.
    if (!isNone) return false;
    if (target === 0) return true;
    return target > 0 ? i === lastUsable(lanes) : i === firstUsable(lanes);
  });
}

function firstUsable(lanes: Lane[]) { return lanes.findIndex((l) => !laneEnds(l)); }
function lastUsable(lanes: Lane[]) {
  for (let i = lanes.length - 1; i >= 0; i--) if (!laneEnds(lanes[i]!)) return i;
  return -1;
}

/** Lanes the driver may use for the route's movement at this approach. */
export function allowedLanes(ap: Approach, opts: Pick<PlannerOptions, 'carpool'>): boolean[] {
  const lanes = ap.lanes ?? [];
  const byMarking = markingAllows(lanes, ap.movement);
  return lanes.map((l, i) => {
    if (!accessOk(l, opts)) return false;
    if (laneEnds(l)) return false;
    // Providers (Valhalla, OSRM) mark lanes "valid" for the upcoming turn even at junctions
    // before it, so their verdict is only used at the turn itself.
    return ap.isManeuver && l.providerValid !== undefined ? l.providerValid : byMarking[i]!;
  });
}
