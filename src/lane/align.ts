import { isTurnMarking, laneEnds } from './movement';
import type { Approach, Lane } from './types';

/**
 * Where each lane of approach A goes on approach B (the next intersection with data).
 * Lane numbers shift between segments: turn pockets open, lanes end, a right-turn lane
 * peels off and a new lane starts. This works out the correspondence.
 *
 * map[i] = lane index on B, or -1 if lane i doesn't continue onto B's road
 * (it turned away at A or ended). `inferred` is true when the side a lane was
 * added or dropped on had to be assumed rather than read from markings.
 */
export interface LaneMap {
  map: number[];
  /** Lanes of B that no lane of A feeds: new pockets or added lanes. */
  added: number[];
  /** Added lanes that are turn-only: a pocket that opens shortly before B. */
  pockets: number[];
  /** Lanes of A that continue but have no room on B (lane drop without a merge marking). */
  dropped: number[];
  inferred: boolean;
}

const LEFTISH = new Set(['left', 'sharp_left', 'uturn']);
const RIGHTISH = new Set(['right', 'sharp_right']);

function onlyTurns(l: Lane, set: Set<string>): boolean {
  const ms = l.turns.filter(isTurnMarking);
  return ms.length > 0 && ms.every((t) => set.has(t));
}

/**
 * @param a       approach being left
 * @param b       next approach on the route (must have lanes)
 * @param through lanes of A that make the route's movement at A (from allowedLanes,
 *                but ignoring access: a carpool lane still physically continues)
 * @param driveOnRight right-hand traffic (where added lanes most often appear on the right)
 */
export function alignLanes(a: Approach, b: Approach, through: boolean[], driveOnRight = true): LaneMap {
  const bl = b.lanes ?? [];
  const n = bl.length;
  const cont = through.map((ok, i) => (ok && !laneEnds(a.lanes![i]!) ? i : -1)).filter((i) => i >= 0);
  const c = cont.length;
  const map = new Array<number>(through.length).fill(-1);
  let inferred = false;
  const added: number[] = [];
  const dropped: number[] = [];

  const result = (r: Omit<LaneMap, 'pockets'>): LaneMap => ({
    ...r,
    pockets: r.added.filter((j) => onlyTurns(bl[j]!, LEFTISH) || onlyTurns(bl[j]!, RIGHTISH)),
  });
  if (c === 0 || n === 0) return result({ map, added: [...bl.keys()], dropped, inferred: true });

  if (a.isManeuver && a.movement !== 'straight') {
    // Turning lanes land on the new road from the near edge: right turns fill from the right,
    // left turns from the left. Double turn lanes keep their order.
    const fromRight = a.movement.includes('right');
    // Turn-only pockets on the near side of the new road open after the turn: you land
    // beside them, not in them (unless every lane is one).
    let skip = 0;
    if (fromRight) { while (skip < n - 1 && onlyTurns(bl[n - 1 - skip]!, RIGHTISH)) skip++; }
    else { while (skip < n - 1 && onlyTurns(bl[skip]!, LEFTISH)) skip++; }
    if (n - skip < c) skip = Math.max(0, n - c);
    for (let k = 0; k < c; k++) {
      const src = fromRight ? cont[c - 1 - k]! : cont[k]!;
      const dst = fromRight ? n - 1 - skip - k : skip + k;
      if (dst >= 0 && dst < n) map[src] = dst; else dropped.push(src);
    }
    for (let j = 0; j < n; j++) if (!map.includes(j)) added.push(j);
    return result({ map, added, dropped, inferred: c !== n });
  }

  if (n >= c) {
    // Extra lanes on B: turn pockets that open on their own side, else assume the usual side.
    let extra = n - c;
    let leftPockets = 0;
    while (leftPockets < n && onlyTurns(bl[leftPockets]!, LEFTISH)) leftPockets++;
    let rightPockets = 0;
    while (rightPockets < n && onlyTurns(bl[n - 1 - rightPockets]!, RIGHTISH)) rightPockets++;
    let addL = Math.min(leftPockets, extra);
    let addR = Math.min(rightPockets, extra - addL);
    // Both sides have pockets but only some are new. A turn lane that already exists on A
    // carries on into B's pocket on that side, so the new one is on the other side.
    if (leftPockets > 0 && rightPockets > 0 && leftPockets + rightPockets > extra) {
      inferred = true;
      const aRight = a.lanes!.some((l) => onlyTurns(l, RIGHTISH));
      const aLeft = a.lanes!.some((l) => onlyTurns(l, LEFTISH));
      if (aRight && !aLeft) { addL = Math.min(leftPockets, extra); addR = extra - addL; }
      else if (aLeft && !aRight) { addR = Math.min(rightPockets, extra); addL = extra - addR; }
    }
    const rest = extra - addL - addR;
    if (rest > 0) {
      inferred = true;
      if (driveOnRight) addR += rest; else addL += rest;
    }
    for (let k = 0; k < c; k++) map[cont[k]!] = addL + k;
    for (let j = 0; j < addL; j++) added.push(j);
    for (let j = n - addR; j < n; j++) added.push(j);
    return result({ map, added, dropped, inferred });
  }

  // Fewer lanes on B and no merge marking said which: assume the curb lane drops
  // (right in right-hand traffic). Flagged as inferred so messages hedge.
  inferred = true;
  const drop = c - n;
  const keep = driveOnRight ? cont.slice(0, n) : cont.slice(drop);
  const gone = driveOnRight ? cont.slice(n) : cont.slice(0, drop);
  keep.forEach((src, k) => (map[src] = k));
  dropped.push(...gone);
  return result({ map, added, dropped, inferred });
}
