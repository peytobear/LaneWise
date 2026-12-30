// Routing on free OpenStreetMap data through a Valhalla server (default: the FOSSGIS public
// instance). Valhalla's OSRM-compatible output gives lane markings per intersection; two
// optional follow-up calls add traffic-light flags, lane counts and cross-street names.
import { decodePolyline, haversine, Line, type LonLat } from '../geo/geo';
import { parseRoadData, stopsAlongRoute, type RoadData } from './roadData';
import { movementFromAngle } from '../lane/movement';
import { parseAccessLanes, parseTurn } from '../lane/osm';
import type { Approach, Lane, Movement } from '../lane/types';
import type { NavRoute, NavStep, RouteRequest, RoutingProvider , SpeedLimit } from './types';

export const FOSSGIS_VALHALLA = 'https://valhalla1.openstreetmap.de';
const OVERPASS = 'https://overpass-api.de/api/interpreter';

interface OsrmLane { indications: string[]; valid: boolean; active?: boolean }
interface OsrmIntersection { location: LonLat; bearings: number[]; in?: number; out?: number; lanes?: OsrmLane[]; geometry_index?: number; classes?: string[] }
interface OsrmStep { name: string; distance: number; duration: number; maneuver: { type: string; modifier?: string; instruction?: string; location: LonLat }; intersections: OsrmIntersection[] }
interface OsrmRoute { distance: number; duration: number; geometry: string; legs: { steps: OsrmStep[]; summary?: string }[] }

export interface TraceEdge {
  way_id: number; lane_count?: number; forward?: boolean; road_class?: string; speed?: number; names?: string[];
  /** Legal limit in km/h from OpenStreetMap's maxspeed; missing or 0 when unknown. */
  speed_limit?: number;
  begin_shape_index: number; end_shape_index: number; end_node?: { traffic_signal?: boolean };
}
export interface Enrichment {
  /** Matched shape from trace_attributes. */
  shape?: LonLat[];
  edges?: TraceEdge[];
  /** Names of streets meeting at each approach (by approach index). */
  crossNames?: Map<number, string>;
  /** OSM way tags by way id (for hov/bus/bike lanes). */
  wayTags?: Map<number, Record<string, string>>;
}

const MODIFIER: Record<string, Movement> = {
  uturn: 'uturn', 'sharp left': 'sharp_left', left: 'left', 'slight left': 'slight_left', straight: 'straight',
  'slight right': 'slight_right', right: 'right', 'sharp right': 'sharp_right',
};

/** Convert one Valhalla (OSRM-format) route into the app's route + lane model. Pure. */
export function parseValhallaRoute(r: OsrmRoute, id: string, enr: Enrichment = {}): NavRoute {
  const coords = decodePolyline(r.geometry, 6);
  const line = new Line(coords);
  const steps = r.legs.flatMap((l) => l.steps);
  const approaches: Approach[] = [];
  const approachCoords: LonLat[] = [];
  const navSteps: NavStep[] = [];

  // Map trace edges to the nodes they end at, for signal flags and lane counts.
  const nodeInfo: { p: LonLat; edge: TraceEdge }[] = [];
  if (enr.shape && enr.edges) {
    for (const e of enr.edges) {
      const p = enr.shape[e.end_shape_index];
      if (p) nodeInfo.push({ p, edge: e });
    }
  }
  const nodeAt = (p: LonLat) => {
    let best: (typeof nodeInfo)[number] | undefined, bd = 12;
    for (const n of nodeInfo) { const d = haversine(n.p, p); if (d < bd) { bd = d; best = n; } }
    return best;
  };

  steps.forEach((st, si) => {
    const isFirst = si === 0;
    const arrive = st.maneuver.type === 'arrive';
    const stepDist = distAlong(line, st.intersections[0]?.geometry_index, st.maneuver.location);
    navSteps.push({ distance: stepDist, instruction: st.maneuver.instruction ?? '', name: st.name, type: st.maneuver.type, modifier: st.maneuver.modifier });
    if (arrive) return;
    st.intersections.forEach((ix, k) => {
      if (ix.in === undefined || ix.out === undefined) return; // departure point
      const isManeuverPoint = k === 0 && !isFirst;
      const roadStep = isManeuverPoint ? steps[si - 1]! : st;
      const speed = roadStep.duration > 0 ? roadStep.distance / roadStep.duration : 13;
      let movement: Movement;
      let isManeuver = false;
      if (isManeuverPoint) {
        const mod = st.maneuver.modifier ?? 'straight';
        movement = Object.hasOwn(MODIFIER, mod) ? MODIFIER[mod]! : 'straight';
        const passive = ['new name', 'continue', 'notification'].includes(st.maneuver.type) && movement === 'straight';
        isManeuver = !passive;
      } else {
        const inBearing = (ix.bearings[ix.in]! + 180) % 360;
        movement = movementFromAngle(ix.bearings[ix.out]! - inBearing);
      }
      const lanes: Lane[] | null = ix.lanes?.length
        ? ix.lanes.map((l) => ({ turns: l.indications.map(parseTurn), providerValid: l.valid }))
        : null;
      const node = nodeAt(ix.location);
      const edge = node?.edge;
      if (lanes && edge && enr.wayTags) applyAccess(lanes, enr.wayTags.get(edge.way_id), edge.forward);
      const ai = approaches.length;
      approaches.push({
        id: `${id}:${si}:${k}`,
        distance: distAlong(line, ix.geometry_index, ix.location),
        name: isManeuverPoint ? st.name : enr.crossNames?.get(ai) ?? '',
        movement,
        isManeuver,
        lanes,
        laneCount: edge?.lane_count,
        speed,
        signal: enr.edges ? node?.edge.end_node?.traffic_signal ?? false : undefined,
        busy: speed > 20 || (edge?.lane_count ?? 0) >= 4 || ['motorway', 'trunk'].includes(edge?.road_class ?? ''),
      });
      approachCoords.push(ix.location);
    });
  });

  const summary = r.legs.map((l) => l.summary).filter(Boolean).join(', ') || mainRoads(steps);
  return {
    id, provider: 'valhalla', coords, length: line.length, duration: r.duration, durationHasTraffic: false,
    summary, steps: navSteps, approachCoords,
    model: { approaches, length: line.length },
    enrichment: { signals: !!enr.edges, crossStreets: !!enr.crossNames, laneAccess: !!enr.wayTags },
    speedLimits: speedLimitsFrom(enr),
  };
}

function distAlong(line: Line, gi: number | undefined, p: LonLat): number {
  if (gi !== undefined && gi < line.cum.length) return line.cum[gi]!;
  return line.project(p).along;
}

function mainRoads(steps: OsrmStep[]): string {
  const byName = new Map<string, number>();
  for (const s of steps) if (s.name) byName.set(s.name, (byName.get(s.name) ?? 0) + s.distance);
  return [...byName].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([n]) => n).join(', ');
}

/** Mark carpool/bus/bike lanes from OSM `*:lanes` tags, only when lane counts line up. */
export function applyAccess(lanes: Lane[], tags: Record<string, string> | undefined, forward = true) {
  if (!tags) return;
  const oneway = tags.oneway === 'yes' || tags.oneway === '1' || ['motorway', 'motorway_link'].includes(tags.highway ?? '');
  const acc = parseAccessLanes(tags, oneway ? '' : forward ? ':forward' : ':backward') ?? (oneway ? undefined : parseAccessLanes(tags));
  if (!acc || acc.length !== lanes.length) return;
  acc.forEach((a, i) => { if (a) lanes[i]!.access = a; });
}

// ---- Network ------------------------------------------------------------------------------
async function postJSON<T>(url: string, body: unknown, signal?: AbortSignal, timeoutMs = 15000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  signal?.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`${r.status} ${text.slice(0, 200)}`);
    }
    return (await r.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Raw responses by route id, kept so enrich() can rebuild a route with more detail. */
const RAW = new Map<string, OsrmRoute>();

export class ValhallaProvider implements RoutingProvider {
  readonly name = 'Valhalla (OpenStreetMap)';
  readonly attribution = 'Routing © Valhalla / FOSSGIS · Data © OpenStreetMap contributors';
  constructor(private base = FOSSGIS_VALHALLA, private overpass = OVERPASS) {}

  async route(req: RouteRequest, signal?: AbortSignal): Promise<NavRoute[]> {
    const from: Record<string, unknown> = { lon: req.from[0], lat: req.from[1] };
    if (req.heading !== undefined) { from.heading = Math.round(req.heading); from.heading_tolerance = 45; }
    const body = {
      locations: [from, { lon: req.to[0], lat: req.to[1] }],
      costing: 'auto',
      costing_options: {
        auto: {
          use_tolls: req.avoidTolls ? 0 : 0.5,
          use_highways: req.avoidHighways ? 0 : 1,
          ...(req.carpool ? { include_hov2: true } : {}),
        },
      },
      format: 'osrm',
      banner_instructions: true,
      language: req.language ?? 'en-US',
      ...(req.alternatives ? { alternates: 2 } : {}),
    };
    const res = await postJSON<{ routes?: OsrmRoute[]; message?: string }>(`${this.base}/route`, body, signal);
    if (!res.routes?.length) throw new Error(res.message ?? 'No route found');
    // Return straight away; lane details (lights, street names, carpool lanes) come from
    // enrich(), so the routes can be shown while those lookups run.
    const stamp = Date.now();
    return res.routes.map((r, i) => {
      const nr = parseValhallaRoute(r, `v${stamp}-${i}`);
      RAW.set(nr.id, r);
      return nr;
    });
  }

  /**
   * Adds traffic lights, lane counts, cross-street names and carpool/bus lanes. All routes
   * are looked up at once, in parallel; one Overpass query covers every route. Best-effort:
   * whatever fails is left out and the route says so (lower lane confidence).
   */
  async enrich(routes: NavRoute[], opts: { onPartial?: (routes: NavRoute[]) => void; signal?: AbortSignal } = {}): Promise<NavRoute[]> {
    const raws = routes.map((r) => RAW.get(r.id));
    const enrs: Enrichment[] = await Promise.all(raws.map(async (raw) => {
      if (!raw) return {};
      const [ta, names] = await Promise.all([
        this.traceAttributes(raw, opts.signal).catch(() => undefined),
        this.crossNames(raw, opts.signal).catch(() => undefined),
      ]);
      return { shape: ta?.shape, edges: ta?.edges, crossNames: names };
    }));
    const build = (data?: RoadData) => routes.map((r, i) => {
      const raw = raws[i], enr = enrs[i]!;
      if (!raw) return r;
      const nr = parseValhallaRoute(raw, r.id, { ...enr, wayTags: data?.tags });
      if (data && enr.edges && enr.shape) nr.stopSigns = stopsAlongRoute(data, enr.edges, enr.shape);
      return nr;
    });
    const ids = [...new Set(enrs.flatMap((e) => (e.edges ?? []).map((x) => x.way_id)))];
    if (!ids.length) return build();
    const early = opts.onPartial ? build() : undefined;
    if (early) opts.onPartial!(early);
    const data = await this.roadData(ids, opts.signal).catch(() => undefined);
    return data ? build(data) : early ?? build();
  }

  private async traceAttributes(r: OsrmRoute, signal?: AbortSignal) {
    const ta = await postJSON<{ shape: string; edges: TraceEdge[] }>(`${this.base}/trace_attributes`, {
      encoded_polyline: r.geometry, shape_match: 'edge_walk', costing: 'auto',
      filters: { attributes: ['edge.way_id', 'edge.lane_count', 'edge.forward', 'edge.road_class', 'edge.speed', 'edge.names', 'edge.speed_limit', 'edge.begin_shape_index', 'edge.end_shape_index', 'node.traffic_signal', 'shape'], action: 'include' },
    }, signal, 12000);
    return { shape: decodePolyline(ta.shape, 6), edges: ta.edges };
  }

  /** Cross-street names for intersections that carry lane data, in one request. */
  private async crossNames(r: OsrmRoute, signal?: AbortSignal): Promise<Map<number, string> | undefined> {
    const steps = r.legs.flatMap((l) => l.steps);
    const routeNames = new Set(steps.map((s) => s.name).filter(Boolean));
    const pts: { ai: number; p: LonLat }[] = [];
    let ai = 0;
    steps.forEach((st, si) => {
      if (st.maneuver.type === 'arrive') return;
      st.intersections.forEach((ix, k) => {
        if (ix.in === undefined || ix.out === undefined) return;
        if (!(k === 0 && si > 0) && ix.lanes?.length && pts.length < 40) pts.push({ ai, p: ix.location });
        ai++;
      });
    });
    if (!pts.length) return new Map();
    const loc = await postJSON<{ edges?: { distance: number; edge_info?: { names?: string[] } }[] }[]>(`${this.base}/locate`, {
      locations: pts.map((x) => ({ lon: x.p[0], lat: x.p[1] })), costing: 'auto', verbose: true,
    }, signal, 10000);
    const out = new Map<number, string>();
    loc.forEach((l, i) => {
      const names = (l.edges ?? []).filter((e) => e.distance < 6).flatMap((e) => e.edge_info?.names ?? []);
      const cross = names.find((n) => !routeNames.has(n));
      if (cross) out.set(pts[i]!.ai, cross);
    });
    return out;
  }

  /** Share one Overpass request across alternatives. Only fetch node lists for ways with stops. */
  private async roadData(ids: number[], signal?: AbortSignal): Promise<RoadData | undefined> {
    const q = `[out:json][timeout:8];
      way(id:${ids.slice(0, 1200).join(',')})->.roads;
      way.roads[~"^(hov|bus|psv|bicycle|access|motor_vehicle):lanes"~"."];out tags;
      node(w.roads)["highway"="stop"]->.stops;
      .stops out body;
      way.roads(bn.stops);out body;`;
    const ctl = new AbortController();
    if (signal?.aborted) return;
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const resp = await fetch(this.overpass, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
      if (!resp.ok) return undefined;
      return parseRoadData((await resp.json()).elements);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Speed limits along the route as distance ranges, merged where the limit doesn't change. */
export function speedLimitsFrom(enr: Enrichment): SpeedLimit[] {
  if (!enr.shape?.length || !enr.edges?.length) return [];
  const cum = [0];
  for (let i = 1; i < enr.shape.length; i++) cum.push(cum[i - 1]! + haversine(enr.shape[i - 1]!, enr.shape[i]!));
  const out: SpeedLimit[] = [];
  for (const e of enr.edges) {
    const kmh = e.speed_limit ?? 0;
    const from = cum[e.begin_shape_index], to = cum[e.end_shape_index];
    if (from === undefined || to === undefined || to <= from) continue;
    if (!(kmh > 0 && kmh < 200)) continue; // 0 = unknown; 255 is Valhalla's "no data"/unlimited marker
    const last = out[out.length - 1];
    if (last && last.kmh === kmh && Math.abs(last.to - from) < 1) last.to = to;
    else out.push({ from, to, kmh });
  }
  return out;
}
