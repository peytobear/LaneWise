import { Line, type LonLat } from '../geo/geo';
import type { TraceEdge } from './valhalla';

type Tags = Record<string, string>;
type Element = { id: number; tags?: Tags } & (
  { type: 'node'; lon: number; lat: number } | { type: 'way'; nodes?: number[] }
);
interface Stop { id: number; p: LonLat; direction?: string; all: boolean }
export interface RoadData {
  tags: Map<number, Tags>;
  stops: Map<number, Stop[]>;
}

/** Keep the way membership so a side street or an alternative route can't add signs. */
export function parseRoadData(elements: Element[]): RoadData {
  const tags = new Map<number, Tags>(), stops = new Map<number, Stop[]>();
  const nodes = new Map<number, Stop>();
  for (const e of elements) {
    if (e.type !== 'node' || e.tags?.highway !== 'stop') continue;
    nodes.set(e.id, { id: e.id, p: [e.lon, e.lat], direction: e.tags.direction, all: e.tags.stop === 'all' });
  }
  for (const e of elements) {
    if (e.type !== 'way') continue;
    tags.set(e.id, e.tags ?? {});
    if (e.nodes) stops.set(e.id, e.nodes.flatMap(id => nodes.get(id) ?? []));
  }
  return { tags, stops };
}

export function stopsAlongRoute(data: RoadData, edges: TraceEdge[], shape: LonLat[]): LonLat[] {
  const found = new Map<number, LonLat>();
  for (const e of edges) {
    const stops = data.stops.get(e.way_id);
    if (!stops?.length) continue;
    const line = new Line(shape.slice(e.begin_shape_index, e.end_shape_index + 1));
    const oneWay = ['yes', '1', 'true', '-1'].includes(data.tags.get(e.way_id)?.oneway ?? '');
    for (const s of stops) {
      if (s.direction && (e.forward == null || s.direction !== (e.forward ? 'forward' : 'backward'))) continue;
      const { offset, along } = line.project(s.p);
      if (offset > 4 || along < 1) continue;
      // An unsigned direction on a two-way street can be for the opposite approach.
      // Only accept it at the upcoming junction, never just after passing one.
      if (!s.direction && !s.all && !oneWay && (line.length - along > 30 || along < line.length / 2)) continue;
      found.set(s.id, s.p);
    }
  }
  return [...found.values()];
}
