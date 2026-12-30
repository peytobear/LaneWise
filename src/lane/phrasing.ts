import type { Approach, LanePlan, RouteModel, Trap, Turn } from './types';

export type Units = 'imperial' | 'metric';

// ---- Distances -------------------------------------------------------------------------
const MILE = 1609.344;
const FOOT = 0.3048;

export function formatDistance(m: number, units: Units): string {
  if (units === 'metric') {
    if (m < 950) return `${Math.max(50, Math.round(m / 50) * 50)} meters`;
    const km = Math.round(m / 100) / 10;
    return km === 1 ? '1 kilometer' : `${km} kilometers`;
  }
  const mi = m / MILE;
  if (mi < 0.17) {
    const ft = m / FOOT;
    return `${Math.max(100, Math.round(ft / (ft < 500 ? 50 : 100)) * (ft < 500 ? 50 : 100))} feet`;
  }
  if (mi < 0.35) return 'a quarter mile';
  if (mi < 0.62) return 'half a mile';
  if (mi < 0.88) return 'three quarters of a mile';
  if (mi < 1.15) return '1 mile';
  const r = mi < 10 ? Math.round(mi * 2) / 2 : Math.round(mi);
  return r === 1 ? '1 mile' : `${r} miles`;
}

/** Compact form for the screen: "0.3 mi", "450 ft", "1.2 km". */
export function shortDistance(m: number, units: Units): string {
  if (units === 'metric') return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
  const mi = m / MILE;
  if (mi < 0.1) return `${Math.round(m / FOOT / 50) * 50} ft`;
  return `${mi.toFixed(mi < 10 ? 1 : 0)} mi`;
}

// ---- Lane names ------------------------------------------------------------------------
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];
const COUNT = ['', 'one', 'two', 'three', 'four', 'five', 'six'];

/** "left", "middle", "second from the left"… (without "the … lane"). */
export function laneName(i: number, n: number): string {
  if (n === 1) return '';
  if (i === 0) return 'left';
  if (i === n - 1) return 'right';
  if (n === 3) return 'middle';
  const fromRight = n - 1 - i;
  return fromRight < i ? `${ORD[fromRight]} from the right` : `${ORD[i]} from the left`;
}

function theLane(i: number, n: number): string {
  if (n === 1) return 'the lane';
  const nm = laneName(i, n);
  if (nm.includes(' from the ')) {
    const [ord, side] = nm.split(' from the ');
    return `the ${ord} lane from the ${side}`;
  }
  return `the ${nm} lane`;
}

/** Human phrase for a set of lanes, e.g. "the middle lane", "the second or third lane from the left". */
export function describeLanes(set: number[], n: number): string {
  const s = [...new Set(set)].sort((a, b) => a - b);
  if (s.length === 0) return '';
  if (s.length === 1) return theLane(s[0]!, n);
  const contiguous = s.every((v, k) => k === 0 || v === s[k - 1]! + 1);
  if (contiguous) {
    const k = s.length;
    if (s[0] === 0) return `the left ${COUNT[k] ?? k} lanes`;
    if (s[k - 1] === n - 1) return `the right ${COUNT[k] ?? k} lanes`;
    if (k === 2) {
      const a = s[0]!, b = s[1]!;
      const fromRight = n - 1 - b < a;
      return fromRight
        ? `the ${ORD[n - 1 - b]} or ${ORD[n - 1 - a]} lane from the right`
        : `the ${ORD[a]} or ${ORD[b]} lane from the left`;
    }
    if (s[0]! + (n - 1 - s[k - 1]!) <= 2 && n - k === 2) return `the middle ${COUNT[k] ?? k} lanes`;
  }
  const names = s.map((i) => laneName(i, n));
  return `the ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]} lane`;
}

// ---- Turns ------------------------------------------------------------------------------
function turnWord(t: Turn): string {
  switch (t) {
    case 'left': case 'sharp_left': return 'left';
    case 'right': case 'sharp_right': return 'right';
    case 'slight_left': return 'bear-left';
    case 'slight_right': return 'bear-right';
    case 'straight': return 'straight';
    case 'uturn': return 'U-turn';
    default: return '';
  }
}

/** "right-turn-only", "left or U-turn only", "straight-only". */
export function onlyPhrase(turns: Turn[]): string {
  const words = [...new Set(turns.map(turnWord).filter(Boolean))];
  if (words.length === 0) return 'not for your direction';
  if (words.length === 1) {
    const w = words[0]!;
    if (w === 'left' || w === 'right') return `${w}-turn-only`;
    return `${w}-only`;
  }
  return `${words.join(' or ')} only`;
}

export function trapPhrase(t: Trap): string {
  switch (t.reason.kind) {
    case 'turn_only': return onlyPhrase(t.reason.turns);
    case 'ends': return 'ends';
    case 'restricted': return t.reason.access === 'hov' ? 'a carpool lane' : t.reason.access === 'bus' ? 'a bus lane' : t.reason.access === 'bike' ? 'a bike lane' : 'restricted';
    case 'wrong_side': return 'on the wrong side';
  }
}

export function maneuverPhrase(ap: Approach): string {
  const onto = ap.name ? ` onto ${ap.name}` : '';
  switch (ap.movement) {
    case 'left': return `Turn left${onto}`;
    case 'right': return `Turn right${onto}`;
    case 'sharp_left': return `Make a sharp left${onto}`;
    case 'sharp_right': return `Make a sharp right${onto}`;
    case 'slight_left': return `Keep left${onto}`;
    case 'slight_right': return `Keep right${onto}`;
    case 'uturn': return 'Make a U-turn';
    case 'straight': return `Continue${onto}`;
  }
}

/** Short version for the last call: "Turn right." */
export function maneuverShort(ap: Approach): string {
  return maneuverPhrase(ap).replace(/ onto .*$/, '');
}

// ---- Places -------------------------------------------------------------------------------
/** "at Oak Street", or "at the next light" / "at the light in a quarter mile". */
export function placePhrase(route: RouteModel, approachIndex: number, pos: number, units: Units): string {
  const ap = route.approaches[approachIndex]!;
  if (ap.name && !ap.isManeuver) return `at ${ap.name}`;
  const isLight = ap.signal === true;
  const kind = isLight ? 'light' : 'intersection';
  const between = route.approaches.filter((a, i) => i < approachIndex && a.distance > pos && (isLight ? a.signal === true : true));
  if (between.length === 0) return `at the next ${kind}`;
  return `at the ${kind} in ${formatDistance(ap.distance - pos, units)}`;
}

export function afterPlace(route: RouteModel, approachIndex: number, pos: number, units: Units): string {
  return placePhrase(route, approachIndex, pos, units).replace(/^at /, 'after ');
}

// ---- Lane advice -------------------------------------------------------------------------
export interface LaneAdvice {
  /** Main line for the screen, e.g. "Stay in the middle lane." Empty when nothing to say. */
  primary: string;
  /** Extra lines (traps, upcoming change, missing data). */
  details: string[];
  /** What to say out loud, or '' to stay quiet. */
  speech: string;
  /** Changes when the advice materially changes; used to avoid repeating ourselves. */
  key: string;
  /** Short lane phrase to attach to a turn announcement ("Use the right lane."), or ''. */
  forTurn: string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function laneAdvice(plan: LanePlan, route: RouteModel, pos: number, units: Units): LaneAdvice {
  const none: LaneAdvice = { primary: '', details: [], speech: '', key: `none:${plan.status}`, forTurn: '' };
  if (plan.status === 'none') return none;
  const n = plan.laneCount;
  const details: string[] = [];
  const target = plan.targetApproach >= 0 ? route.approaches[plan.targetApproach] : undefined;

  // Traps that bite before the turn, on lanes we're not recommending.
  const relevantTraps = plan.traps.filter((t) => t.approachIndex < plan.targetApproach && !plan.recommended.includes(t.lane));
  const nextChange = plan.changes.find((c) => c.windowEnd > pos);
  const trapLines = relevantTraps.slice(0, 2).map((t) => {
    const lane = theLane(t.lane, n);
    const where = placePhrase(route, t.approachIndex, pos, units);
    const towardChange = nextChange && ((nextChange.direction === 'right' && t.lane > Math.max(...plan.recommended)) || (nextChange.direction === 'left' && t.lane < Math.min(...plan.recommended)));
    if (t.reason.kind === 'ends') {
      const before = where.replace(/^at /, 'before ');
      return towardChange ? `Don't move to ${lane} yet. It ends ${before}.` : `${cap(lane)} ends ${before}.`;
    }
    return towardChange
      ? `Don't move to ${lane} yet. It's ${trapPhrase(t)} ${where}.`
      : `${cap(lane)} is ${trapPhrase(t)} ${where}.`;
  });

  if (plan.status === 'no_data' || plan.status === 'infeasible' || plan.recommended.length === 0) {
    const lines = [...trapLines];
    if (plan.status === 'no_data') lines.push('Lane info not available for this turn. Follow the signs.');
    if (plan.status === 'infeasible') lines.push('Lane data here looks inconsistent. Follow the signs.');
    return {
      primary: plan.status === 'no_data' ? 'Lane info not available here' : 'Follow the lane signs',
      details: lines,
      speech: trapLines[0] ?? '',
      key: `nodata:${plan.approachIndex}:${relevantTraps.map((t) => `${t.lane}@${t.approachIndex}`).join(',')}`,
      forTurn: '',
    };
  }

  if (n <= 1) return { ...none, key: `single:${plan.approachIndex}` };

  const rec = describeLanes(plan.recommended, n);
  const allLanes = plan.recommended.length === n;
  const turnDist = target ? target.distance - pos : 0;
  const turnIn = target ? `Your turn is in ${formatDistance(turnDist, units)}.` : '';

  let primary: string;
  let forTurn: string;
  const here = nextChange && nextChange.targetApproach === plan.approachIndex ? nextChange : undefined;
  // A window opening within ~60 m counts as open: no "stay" line seconds before "move".
  const moveNow = !!here && pos >= here.windowStart - (here.intoNewPocket ? 0 : 60);
  if (here && moveNow) {
    const tgt = describeLanes(here.targetLanes, n);
    primary = here.intoNewPocket ? `Move to ${tgt} when it opens.` : pos >= here.advisedAt ? `Move to ${tgt}.` : `Move to ${tgt} when you can.`;
    forTurn = `Use ${tgt}.`;
  } else if (here) {
    // The change is in this stretch but its window hasn't opened: say what to stay in now,
    // named against the lanes that exist now (a pocket that hasn't opened doesn't count).
    const hidden = here.intoNewPocket ? here.pocketLanes : [];
    const nNow = n - hidden.length;
    const from = here.fromLanes.map((j) => j - hidden.filter((h) => h < j).length);
    if (here.intoNewPocket) {
      primary = nNow > 1 ? `Stay in ${describeLanes(from, nNow)}.` : `Your turn lane opens on the ${here.direction} soon.`;
      if (nNow > 1) details.push(`Your turn lane opens on the ${here.direction} before the turn.`);
      forTurn = `Your turn lane opens on the ${here.direction}.`;
    } else {
      primary = `Stay in ${describeLanes(from, n)}.`;
      forTurn = primary;
    }
  } else if (allLanes) {
    primary = 'Any lane works for now.';
    forTurn = '';
  } else {
    primary = `${plan.recommended.length === 1 ? 'Stay in' : 'Use'} ${rec}.`;
    forTurn = primary;
  }

  if (nextChange && !moveNow) {
    const tgtAp = route.approaches[nextChange.targetApproach]!;
    const tgtN = tgtAp.lanes?.length ?? n;
    const tgt = describeLanes(nextChange.targetLanes, tgtN);
    const trapAhead = nextChange.afterTrapApproach !== undefined && route.approaches[nextChange.afterTrapApproach]!.distance > pos;
    if (trapAhead) {
      const after = afterPlace(route, nextChange.afterTrapApproach!, pos, units);
      details.push(`${cap(after)}, move to ${tgt}.${nextChange.targetApproach === plan.targetApproach ? ' ' + turnIn : ''}`);
      forTurn = `${primary.replace(/\.$/, '')} until ${after}.`;
    } else if (nextChange.intoNewPocket && !here) {
      details.push(`Your turn lane opens on the ${nextChange.direction} before the turn.`);
    }
  }
  details.unshift(...trapLines);
  if (moveNow && trapLines.length === 0 && nextChange?.targetApproach === plan.targetApproach) details.push(turnIn);
  if (plan.status === 'partial' && plan.unknownApproaches.length) {
    const u = plan.unknownApproaches.find((i) => i < plan.targetApproach);
    if (u !== undefined) details.push(`No lane info ${placePhrase(route, u, pos, units)}. Watch for turn arrows.`);
  }
  if (nextChange?.tight) details.push("Tight lane change. If you can't get over safely, keep going straight and I'll reroute.");

  const speechParts = allLanes && !moveNow ? trapLines.slice(0, 1) : [primary, ...details.slice(0, 1)];
  const speech = speechParts.join(' ').trim();
  // Keyed on what is said (per turn), so moving from one intersection's data to the next
  // doesn't repeat identical advice.
  // Not the spoken text itself: "in 450 feet" becoming "in 300 feet" is not new advice.
  const key = [
    'lanes', plan.targetApproach, primary,
    relevantTraps.slice(0, 1).map((t) => `${t.approachIndex}:${t.reason.kind}`).join(','),
    nextChange ? `${nextChange.targetApproach}:${nextChange.direction}` : '',
  ].join('|');
  return { primary, details, speech, key, forTurn };
}
