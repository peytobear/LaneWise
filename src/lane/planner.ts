import { alignLanes, type LaneMap } from './align';
import { accessOk, allowedLanes, laneEnds } from './movement';
import {
  DEFAULT_OPTIONS,
  type Approach, type Confidence, type LaneChange, type LanePlan, type PlannerOptions,
  type RouteModel, type Trap, type TrapReason,
} from './types';

// ---- Merge distances ------------------------------------------------------------------
/** Shortest stretch in which one lane change is physically reasonable. */
export function minPerLane(speed: number): number {
  return Math.max(45, speed * 3.5);
}
/** A relaxed lane change, longer on fast or busy roads. */
export function comfortablePerLane(speed: number, busy = false): number {
  return Math.max(120, speed * 7) * (busy ? 1.6 : 1) * (speed > 20 ? 1.3 : 1);
}
/** Nobody should be changing lanes in the queue right at the stop line. */
export const STOP_BUFFER = 30;
/** Clearing the intersection before changing lanes on the far side. */
const CLEAR_BUFFER = 15;
/** Junctions closer than this share one stretch of lanes. */
export const CLUSTER_GAP = 40;
/** Typical turn pocket length, used only to time "when the turn lane opens". */
const POCKET_GUESS = 120;

/** Cost of making `moves` lane changes where `cap` fit comfortably-ish. Over capacity is
 * physically possible but bad, so it's penalised hard rather than forbidden; the change is then flagged tight. */
export function moveCost(moves: number, cap: number): number {
  return moves + (moves > cap ? 100 * (moves - cap) : 0);
}

export function laneChangeCapacity(segment: number, speed: number): number {
  return Math.floor(Math.max(0, segment - STOP_BUFFER - CLEAR_BUFFER) / minPerLane(speed));
}

export function confidenceOf(ap: Approach): Confidence {
  if (ap.lanes && ap.lanes.length > 0) return 'known';
  if (!ap.isManeuver && ap.signal === false) return 'assumed';
  return 'unknown';
}

const INF = Number.POSITIVE_INFINITY;

interface Node {
  ai: number; // index into route.approaches
  ap: Approach;
  known: boolean;
  allowed: boolean[];
  through: boolean[]; // makes the movement, ignoring access (for physical lane continuity)
  cost: number[];
  map?: LaneMap; // to the next node, if both known
}

function trapReason(ap: Approach, lane: number, opts: PlannerOptions): TrapReason {
  const l = ap.lanes![lane]!;
  const ends = laneEnds(l);
  if (ends) return { kind: 'ends', side: ends };
  if (!accessOk(l, opts)) return { kind: 'restricted', access: l.access ?? 'restricted' };
  return { kind: 'turn_only', turns: l.turns };
}

/** Where a lane at node `from` is forced off route if you stay in it, within its block. */
function followTrap(nodes: Node[], from: number, lane: number, opts: PlannerOptions, blockEnd: number): Trap | null {
  let j = lane;
  for (let i = from; i <= blockEnd; i++) {
    const nd = nodes[i]!;
    if (!nd.allowed[j]) return { lane, approachIndex: nd.ai, reason: trapReason(nd.ap, j, opts) };
    const m = nd.map;
    if (i === blockEnd) {
      // Last stop before the turn: a lane that ends on the way to it is still a trap.
      if (m && m.dropped.includes(j)) return { lane, approachIndex: nodes[i + 1]!.ai, reason: { kind: 'ends', side: 'right' } };
      return null;
    }
    if (!m) return null;
    const next = m.map[j]!;
    if (next < 0) {
      // Continues physically but has no room on the next road: it ends.
      return { lane, approachIndex: nodes[i + 1]!.ai, reason: { kind: 'ends', side: 'right' } };
    }
    j = next;
  }
  return null;
}

/** Index on B a lane of A ends up in, and how many forced moves (lane drop) that takes. */
function landing(m: LaneMap, j: number, nB: number): { p: number; forced: number } | null {
  const p = m.map[j]!;
  if (p >= 0) return { p, forced: 0 };
  if (m.dropped.includes(j)) {
    // Merge into the nearest lane that continues.
    const kept = m.map.map((x, i) => [i, x] as const).filter(([, x]) => x >= 0);
    if (kept.length === 0) return null;
    let best = kept[0]!;
    for (const k of kept) if (Math.abs(k[0] - j) < Math.abs(best[0] - j)) best = k;
    return { p: Math.min(best[1], nB - 1), forced: 1 };
  }
  return null;
}

/**
 * Plan lanes from position `pos` (metres from route start) to the next turn, and through
 * any turns that follow closely. Never guesses at intersections without data.
 */
export function planLanes(route: RouteModel, pos: number, options: Partial<PlannerOptions> = {}): LanePlan {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const aps = route.approaches;
  const empty = (status: LanePlan['status'], target = -1, horizon = -1): LanePlan => ({
    status, approachIndex: -1, laneCount: 0, recommended: [], traps: [], changes: [],
    targetApproach: target, horizonEnd: horizon, unknownApproaches: [], minChanges: 0,
  });

  const firstAhead = aps.findIndex((a) => a.distance > pos + 1);
  if (firstAhead < 0) return empty('none');
  const target = aps.findIndex((a, i) => i >= firstAhead && a.isManeuver);
  if (target < 0) return empty('none');
  let horizonEnd = target;
  for (let i = target + 1; i < aps.length; i++) {
    if (!aps[i]!.isManeuver) continue;
    if (aps[i]!.distance - aps[horizonEnd]!.distance < opts.quickTurnGap) horizonEnd = i;
    else break;
  }

  // The last known approach behind us anchors "move over now" advice in the current stretch.
  let back = -1;
  for (let i = firstAhead - 1; i >= 0; i--) {
    const c = confidenceOf(aps[i]!);
    if (c === 'known') { back = i; break; }
    if (c === 'unknown') break;
  }

  const idx0: number[] = [];
  if (back >= 0) idx0.push(back);
  for (let i = firstAhead; i <= horizonEnd; i++) if (confidenceOf(aps[i]!) !== 'assumed') idx0.push(i);
  // A minor junction a few metres before the next one, with the same lane count, is the same
  // stretch of lanes (data often repeats the turn's lane array there): plan on the later one.
  const idx = idx0.filter((ai, k) => {
    const nx = idx0[k + 1];
    if (nx === undefined || k === 0 && back >= 0) return true;
    const a = aps[ai]!, b = aps[nx]!;
    return !(a.lanes && b.lanes && !a.isManeuver && b.distance - a.distance < CLUSTER_GAP && a.lanes.length === b.lanes.length);
  });

  const nodes: Node[] = idx.map((ai) => {
    const ap = aps[ai]!;
    const known = confidenceOf(ap) === 'known';
    const allowed = known ? allowedLanes(ap, opts) : [];
    const through = known ? allowedLanes(ap, { carpool: true }) : [];
    if (known) continuingTurnLanes(aps, ai, allowed, through, opts);
    return { ai, ap, known, allowed, through, cost: [] };
  });
  const startNode = back >= 0 ? 1 : 0; // first node ahead of us
  const unknownApproaches = nodes.filter((n, i) => i >= startNode && !n.known).map((n) => n.ai);
  const targetNode = nodes.findIndex((n) => n.ai === target);

  // ---- Backward pass: fewest lane changes from each lane to the end of its block ----
  for (let i = nodes.length - 1; i >= 0; i--) {
    const nd = nodes[i]!;
    if (!nd.known) continue;
    const next = nodes[i + 1];
    if (!next || !next.known) {
      nd.cost = nd.allowed.map((ok) => (ok ? 0 : INF));
      continue;
    }
    nd.map = alignLanes(nd.ap, next.ap, nd.through);
    const cap = laneChangeCapacity(next.ap.distance - nd.ap.distance, next.ap.speed);
    const nB = next.ap.lanes!.length;
    nd.cost = nd.allowed.map((ok, j) => {
      if (!ok) return INF;
      const land = landing(nd.map!, j, nB);
      if (!land) return INF;
      let best = INF;
      for (let k = 0; k < nB; k++) {
        best = Math.min(best, moveCost(Math.abs(k - land.p) + land.forced, cap) + next.cost[k]!);
      }
      return best;
    });
  }

  // The strip shows the first node ahead with data.
  const stripNode = nodes.findIndex((n, i) => i >= startNode && n.known);
  const targetKnown = targetNode >= 0 && nodes[targetNode]!.known;
  if (stripNode < 0) return { ...empty('no_data', target, horizonEnd), unknownApproaches };

  // Block containing the strip node: up to the next unknown node.
  let blockEnd = stripNode;
  while (blockEnd + 1 < nodes.length && nodes[blockEnd + 1]!.known) blockEnd++;
  const sn = nodes[stripNode]!;
  const laneCount = sn.ap.lanes!.length;
  const minCost = Math.min(...sn.cost);
  const targetInBlock = targetNode >= stripNode && targetNode <= blockEnd;

  // Traps on the strip: lanes that turn off, end, or are restricted *before* the turn if
  // you stay in them. A lane that just isn't the turn lane yet is not a trap; at the turn
  // itself (strip == target), lanes that can't make the turn are.
  const trapLimit = targetNode === stripNode ? stripNode : Math.min(blockEnd, targetNode > stripNode ? targetNode - 1 : blockEnd);
  const traps: Trap[] = [];
  for (let j = 0; j < laneCount; j++) {
    const t = followTrap(nodes, stripNode, j, opts, trapLimit);
    if (t) traps.push(t);
  }

  if (!targetKnown || !targetInBlock) {
    // We don't know the lanes at the turn (or can't connect to them). Report only the
    // traps that are in the data; recommend nothing.
    const status = targetKnown ? 'partial' : 'no_data';
    if (status === 'no_data' || !isFinite(minCost)) {
      return { ...empty(status, target, horizonEnd), approachIndex: sn.ai, laneCount, traps, unknownApproaches };
    }
  }

  if (!isFinite(minCost)) {
    return { ...empty('infeasible', target, horizonEnd), approachIndex: sn.ai, laneCount, traps, unknownApproaches };
  }
  const recommended = sn.cost.map((c, j) => (c === minCost ? j : -1)).filter((j) => j >= 0);

  // ---- Forward pass: where the changes happen (as late as the data forces them),
  // then widen each into a window that starts right after the last trap.
  const changes: LaneChange[] = [];
  const startI = back >= 0 && stripNode === 1 && nodes[0]!.known && isFinite(Math.min(...nodes[0]!.cost)) ? 0 : stripNode;
  let S = argmins(nodes[startI]!.cost);
  for (let i = startI; i < blockEnd; i++) {
    const nd = nodes[i]!;
    const next = nodes[i + 1]!;
    const nB = next.ap.lanes!.length;
    const nextS = new Set<number>();
    const fromLanes = new Set<number>();
    let moved = 0;
    let dir: 'left' | 'right' = 'right';
    for (const j of S) {
      const land = landing(nd.map!, j, nB);
      if (!land) continue;
      const cap = laneChangeCapacity(next.ap.distance - nd.ap.distance, next.ap.speed);
      fromLanes.add(land.p);
      let bestTotal = INF;
      for (let k = 0; k < nB; k++) bestTotal = Math.min(bestTotal, moveCost(Math.abs(k - land.p) + land.forced, cap) + next.cost[k]!);
      let bestMove = INF;
      const picks: number[] = [];
      for (let k = 0; k < nB; k++) {
        const mv = Math.abs(k - land.p);
        if (moveCost(mv + land.forced, cap) + next.cost[k]! !== bestTotal) continue;
        if (mv < bestMove) { bestMove = mv; picks.length = 0; }
        if (mv === bestMove) picks.push(k);
      }
      for (const k of picks) {
        nextS.add(k);
        if (k !== land.p && Math.abs(k - land.p) >= moved) { moved = Math.abs(k - land.p); dir = k > land.p ? 'right' : 'left'; }
      }
    }
    // A forced merge (lane drop) isn't advice we need to give; only real choices are.
    if (moved > 0) {
      const ch = makeChange(nodes, i + 1, [...nextS].sort((a, b) => a - b), dir, moved, pos, opts, startI);
      ch.fromLanes = [...fromLanes].sort((a, b) => a - b);
      ch.pocketLanes = nd.map!.pockets;
      changes.push(ch);
    }
    S = [...nextS];
    if (S.length === 0) break;
  }

  const status = targetInBlock && unknownApproaches.every((u) => u > target) ? 'full' : 'partial';
  return {
    status, approachIndex: sn.ai, laneCount, recommended, traps,
    changes: changes.filter((c) => c.windowEnd > pos - 1 || c.targetApproach >= firstAhead),
    targetApproach: target, horizonEnd, unknownApproaches, minChanges: minCost,
  };
}

/**
 * Mappers repeat a turn lane's `turn:lanes` on every short way leading to the turn, so a
 * quiet junction (no light) shortly before a right turn often shows the right lane as
 * "right only". That lane carries on to our turn; it isn't a trap. Only applied to
 * junctions without a light: traps at lights are the ones that matter and stay strict.
 */
const CONTINUE_GAP = 200;
function continuingTurnLanes(aps: Approach[], ai: number, allowed: boolean[], through: boolean[], opts: PlannerOptions) {
  const ap = aps[ai]!;
  if (ap.isManeuver || ap.signal === true || !ap.lanes) return;
  const nextMan = aps.find((x, i) => i > ai && x.isManeuver);
  if (!nextMan || nextMan.distance - ap.distance > CONTINUE_GAP) return;
  const side = nextMan.movement.includes('right') ? 'right' : nextMan.movement.includes('left') || nextMan.movement === 'uturn' ? 'left' : null;
  if (!side) return;
  ap.lanes.forEach((l, j) => {
    if (allowed[j] && through[j]) return;
    const ms = l.turns.filter((t) => t !== 'none');
    const sameSide = ms.length > 0 && ms.every((t) => (side === 'right' ? t.includes('right') : t.includes('left') || t === 'uturn'));
    if (!sameSide || laneEnds(l)) return;
    through[j] = true;
    if (accessOk(l, opts)) allowed[j] = true;
  });
}

function argmins(cost: number[]): number[] {
  const m = Math.min(...cost);
  return cost.map((c, j) => (c === m ? j : -1)).filter((j) => j >= 0);
}

function makeChange(
  nodes: Node[], t: number, targetLanes: number[], direction: 'left' | 'right', count: number,
  pos: number, opts: PlannerOptions, firstNode: number,
): LaneChange {
  const tn = nodes[t]!;
  const speed = tn.ap.speed;
  // Walk back from the target to find the earliest point the target lane(s) are safe.
  let T = new Set(targetLanes);
  let windowStart = nodes[firstNode]!.ap.distance;
  let afterTrapApproach: number | undefined;
  let intoNewPocket = false;
  let segmentStart = -Infinity;
  for (let q = t - 1; q >= firstNode; q--) {
    const nd = nodes[q]!;
    const feeders = nd.map!.map.map((x, j) => (T.has(x) ? j : -1)).filter((j) => j >= 0);
    if (feeders.length === 0) {
      if ([...T].every((k) => nd.map!.pockets.includes(k))) {
        // A turn pocket: it opens somewhere before the next stop line. Moves across existing
        // lanes can start right away; only the last one waits for the pocket.
        intoNewPocket = true;
        segmentStart = nd.ap.distance + CLEAR_BUFFER;
        windowStart = count > 1 ? segmentStart : Math.max(segmentStart, nodes[q + 1]!.ap.distance - POCKET_GUESS - STOP_BUFFER);
      } else {
        // A through lane that starts after this intersection, typically where a turn-only
        // lane peeled off. That turn-only lane is the trap the window has to clear.
        windowStart = nd.ap.distance + CLEAR_BUFFER;
        if (nd.allowed.some((ok) => !ok)) afterTrapApproach = nd.ai;
      }
      break;
    }
    const safe = feeders.filter((j) => nd.allowed[j]);
    if (safe.length === 0) {
      afterTrapApproach = nd.ai;
      windowStart = nd.ap.distance + CLEAR_BUFFER;
      break;
    }
    T = new Set(safe);
    windowStart = q === firstNode ? Math.min(nd.ap.distance, pos) : nd.ap.distance;
  }
  windowStart = Math.max(windowStart, Math.min(pos, tn.ap.distance));
  const windowEnd = tn.ap.distance - STOP_BUFFER - count * minPerLane(speed);
  const lead = count * comfortablePerLane(speed, tn.ap.busy) * opts.warnFactor + speed * 4;
  const advisedAt = Math.min(Math.max(tn.ap.distance - STOP_BUFFER - lead, windowStart), Math.max(windowEnd, windowStart));
  // Pocket length is unknown, so judge a pocket change on the whole stretch, not the guess.
  const judgedFrom = intoNewPocket ? Math.max(segmentStart, Math.min(pos, tn.ap.distance)) : windowStart;
  const tight = windowEnd - judgedFrom < count * comfortablePerLane(speed, tn.ap.busy) * 0.5;
  return {
    direction, count, targetLanes, targetApproach: tn.ai, windowStart, windowEnd, advisedAt,
    tight, afterTrapApproach, intoNewPocket, fromLanes: [], pocketLanes: [],
  };
}

// ---- Route overview (for the route preview screen) ------------------------------------
export interface RouteLaneSummary {
  lightsTotal: number;
  lightsWithData: number;
  maneuversTotal: number;
  maneuversWithData: number;
  /** Spots worth a heads-up: a trap lane on the way to a turn, or a tight change. */
  trickySpots: { approachIndex: number; kind: 'trap' | 'tight' | 'no_data_light' }[];
}

export function summarizeRoute(route: RouteModel, options: Partial<PlannerOptions> = {}): RouteLaneSummary {
  const aps = route.approaches;
  const maneuvers = aps.filter((a) => a.isManeuver);
  const tricky = new Map<number, 'trap' | 'tight' | 'no_data_light'>();
  let pos = 0;
  for (let i = 0; i < aps.length; i++) {
    if (!aps[i]!.isManeuver) continue;
    const p = planLanes(route, pos, options);
    // Traps that bite before the turn, on the lane you'd naturally drift into for it.
    for (const t of p.traps) {
      if (t.approachIndex < p.targetApproach && t.reason.kind === 'turn_only') tricky.set(t.approachIndex, 'trap');
    }
    for (const c of p.changes) if (c.tight) tricky.set(c.targetApproach, 'tight');
    pos = aps[i]!.distance + 1;
  }
  for (let i = 0; i < aps.length; i++) {
    const a = aps[i]!;
    if (a.signal && !a.lanes && !tricky.has(i)) tricky.set(i, 'no_data_light');
  }
  return {
    lightsTotal: aps.filter((a) => a.signal).length,
    lightsWithData: aps.filter((a) => a.signal && a.lanes).length,
    maneuversTotal: maneuvers.length,
    maneuversWithData: maneuvers.filter((a) => a.lanes).length,
    trickySpots: [...tricky].map(([approachIndex, kind]) => ({ approachIndex, kind })).sort((a, b) => a.approachIndex - b.approachIndex),
  };
}
