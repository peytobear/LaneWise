// Lane planner data model. Pure data: no DOM, no network, no UI.
// Units: metres and metres/second. Lanes are always indexed left (0) to right.

/** A painted lane marking, as in OSM `turn:lanes` (merge_* means the lane ends). */
export type Turn =
  | 'uturn' | 'sharp_left' | 'left' | 'slight_left' | 'straight'
  | 'slight_right' | 'right' | 'sharp_right' | 'none'
  | 'merge_to_left' | 'merge_to_right';

/** What the route does at an intersection. */
export type Movement =
  | 'uturn' | 'sharp_left' | 'left' | 'slight_left' | 'straight'
  | 'slight_right' | 'right' | 'sharp_right';

/** Who may use a lane. Only 'general' is usable unless carpool is on (then 'hov' too). */
export type LaneAccess = 'general' | 'hov' | 'bus' | 'bike' | 'restricted';

export interface Lane {
  turns: Turn[];
  access?: LaneAccess;
  /**
   * The provider's own verdict on whether this lane can make the route's movement here
   * (Valhalla/OSRM "valid"). It knows the real road angles, so it wins over our
   * indication matching when present.
   */
  providerValid?: boolean;
}

export interface Approach {
  id: string;
  /** Metres from the route start to this intersection. */
  distance: number;
  /** Cross street ("Oak Street"), or the road being turned onto for a maneuver. May be empty. */
  name: string;
  movement: Movement;
  /** True when the route turns or changes road here, false when it goes through. */
  isManeuver: boolean;
  /** Lanes on the approach, left to right. null when the data has no lane markings here. */
  lanes: Lane[] | null;
  /** Lane count when known without markings (OSM `lanes` tag). Display only. */
  laneCount?: number;
  /** Typical speed on the road leading here, m/s. */
  speed: number;
  /** Traffic light here. undefined = the provider doesn't say (treated as "maybe"). */
  signal?: boolean;
  /** Heavy or fast traffic: merges need more room. */
  busy?: boolean;
}

export interface RouteModel {
  approaches: Approach[];
  /** Route length in metres. */
  length: number;
}

export interface PlannerOptions {
  carpool: boolean;
  /** 1 = normal, 1.5 = earlier, 2 = earliest. Scales how early lane changes are advised. */
  warnFactor: number;
  /** Keep planning past a turn when the next turn comes within this many metres. */
  quickTurnGap: number;
}

export const DEFAULT_OPTIONS: PlannerOptions = { carpool: false, warnFactor: 1, quickTurnGap: 600 };

/**
 * How sure we are about an intersection:
 *  known     lane markings present in the data
 *  assumed   no markings, no traffic light, route goes straight: treated as pass-through, said so in the UI
 *  unknown   no markings where it matters (a light, a turn, or a lane-count change): the planner won't guess
 */
export type Confidence = 'known' | 'assumed' | 'unknown';

export type TrapReason =
  | { kind: 'turn_only'; turns: Turn[] }
  | { kind: 'ends'; side: 'left' | 'right' }
  | { kind: 'restricted'; access: LaneAccess }
  | { kind: 'wrong_side' };

export interface Trap {
  /** Lane index on the approach where it bites. */
  lane: number;
  approachIndex: number;
  reason: TrapReason;
}

export interface LaneChange {
  direction: 'left' | 'right';
  /** Number of lanes to cross. */
  count: number;
  /** Lane indices (on the approach `targetApproach`) to end up in. */
  targetLanes: number[];
  targetApproach: number;
  /** Earliest sensible point to change, metres from route start (just after the last trap). */
  windowStart: number;
  /** After this the change is too late to do safely; we stop asking and reroute instead. */
  windowEnd: number;
  /** When we'll suggest moving over: as late as comfortable, never before windowStart. */
  advisedAt: number;
  /** Window is shorter than a comfortable merge. */
  tight: boolean;
  /** Approach index of the trap that sets windowStart, if any. */
  afterTrapApproach?: number;
  /** The lane to move into is a new turn pocket that opens somewhere before the turn. */
  intoNewPocket: boolean;
  /** Lanes (on targetApproach) you'd be in without changing: what to stay in until the window. */
  fromLanes: number[];
  /** Turn pockets on targetApproach that don't exist yet at the start of the stretch. */
  pocketLanes: number[];
}

export type PlanStatus =
  /** Lane data for the whole stretch up to the turn. */
  | 'full'
  /** Data at the turn, but some light or junction on the way has none. */
  | 'partial'
  /** No lane data at the next turn: plain directions only. */
  | 'no_data'
  /** Lanes known, but no lane can make it (data error or impossible merge). */
  | 'infeasible'
  /** Nothing ahead to plan (e.g. arriving). */
  | 'none';

export interface LanePlan {
  status: PlanStatus;
  /** Approach the current lane strip describes (the next one with data), or -1. */
  approachIndex: number;
  laneCount: number;
  /** Lanes to be in now (indices on approachIndex). Empty when no data. */
  recommended: number[];
  /** Trap lanes on approachIndex's strip, and where they bite (may be a later approach). */
  traps: Trap[];
  /** Lane changes still to make, nearest first. */
  changes: LaneChange[];
  /** Index of the maneuver the plan aims at, and the last one included (quick turns). */
  targetApproach: number;
  horizonEnd: number;
  /** Approaches between here and horizonEnd without data where it matters. */
  unknownApproaches: number[];
  /** Fewest lane changes still needed from the best lanes. */
  minChanges: number;
}
