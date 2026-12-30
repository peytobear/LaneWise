// Provider interfaces. Anything that can route or geocode plugs in behind these, so the
// free OSM services can be swapped for a licensed provider later without touching the app.
import type { LonLat } from '../geo/geo';
import type { RouteModel } from '../lane/types';

export interface RouteRequest {
  from: LonLat;
  /** Current heading, degrees: helps a reroute start in the direction you're driving. */
  heading?: number;
  to: LonLat;
  alternatives: boolean;
  avoidTolls: boolean;
  avoidHighways: boolean;
  carpool: boolean;
  language?: string;
}

export interface NavStep {
  /** Metres from route start where this step's maneuver happens. */
  distance: number;
  instruction: string;
  name: string;
  type: string;
  modifier?: string;
}

export interface NavRoute {
  id: string;
  provider: string;
  coords: LonLat[];
  /** Metres. */
  length: number;
  /** Seconds. */
  duration: number;
  /** False when the duration ignores live traffic: the UI then says "without traffic". */
  durationHasTraffic: boolean;
  summary: string;
  steps: NavStep[];
  /** Approach locations, parallel to model.approaches (for map markers). */
  approachCoords: LonLat[];
  /** Mapped stop signs on the travelled portion of the route. */
  stopSigns?: LonLat[];
  model: RouteModel;
  /** Which optional lookups succeeded. Missing ones lower lane confidence and are shown. */
  enrichment: { signals: boolean; crossStreets: boolean; laneAccess: boolean };
  /** Posted speed limits along the route (distance from the start, in metres). Gaps = unknown. */
  speedLimits?: SpeedLimit[];
}

export interface RoutingProvider {
  readonly name: string;
  readonly attribution: string;
  /** Fast: routes as soon as the router answers, possibly without lane details. */
  route(req: RouteRequest, signal?: AbortSignal): Promise<NavRoute[]>;
  /** Optional second step: the same routes (same ids) with more lane detail filled in. */
  enrich?(routes: NavRoute[], opts?: { onPartial?: (routes: NavRoute[]) => void; signal?: AbortSignal }): Promise<NavRoute[]>;
}

export interface Place {
  id: string;
  name: string;
  /** Second line: street, city. */
  detail: string;
  coord: LonLat;
}

export interface GeocodingProvider {
  readonly name: string;
  readonly attribution: string;
  /** localKm: only return places within about this distance of `near`. */
  search(query: string, near?: LonLat, signal?: AbortSignal, localKm?: number): Promise<Place[]>;
  reverse(p: LonLat, signal?: AbortSignal): Promise<Place | null>;
}

export interface SpeedLimit { from: number; to: number; kmh: number }

/** The posted limit at a distance along the route, or null where OpenStreetMap doesn't say. */
export function speedLimitAt(limits: SpeedLimit[] | undefined, pos: number): number | null {
  if (!limits?.length) return null;
  let lo = 0, hi = limits.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, s = limits[mid]!;
    if (pos < s.from) hi = mid - 1; else if (pos >= s.to) lo = mid + 1; else return s.kmh;
  }
  return null;
}
