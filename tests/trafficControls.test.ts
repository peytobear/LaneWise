import { describe, expect, it } from 'vitest';
import { parseRoadData, stopsAlongRoute } from '../src/providers/roadData';
import { controlPoints } from '../src/app/trafficControls';
import { SCENARIOS } from '../src/sim/scenarios';
import { scenarioToRoute } from '../src/sim/synthetic';
import type { LonLat } from '../src/geo/geo';

describe('GPS traffic controls', () => {
  const shape: LonLat[] = [[0, 0], [0, 0.001]];
  const edge = { way_id: 7, begin_shape_index: 0, end_shape_index: 1, forward: true };
  const stop = (id: number, lat: number, tags: Record<string, string> = {}) =>
    ({ type: 'node' as const, id, lon: 0, lat, tags: { highway: 'stop', ...tags } });

  it('matches direction, way and the travelled part of a way, ignoring repeats', () => {
    const data = parseRoadData([
      { type: 'way', id: 7, nodes: [1, 2, 3, 4] },
      { type: 'way', id: 8, nodes: [5] },
      stop(1, 0.0009, { direction: 'forward' }), stop(2, 0.0001, { direction: 'backward' }),
      stop(3, 0.002, { stop: 'all' }), stop(4, 0.001, { stop: 'all' }), stop(5, 0.00092),
    ]);
    expect(stopsAlongRoute(data, [edge, edge], shape)).toEqual([[0, 0.0009], [0, 0.001]]);
    expect(stopsAlongRoute(data, [{ ...edge, forward: false }], [...shape].reverse())).toEqual([[0, 0.0001]]);
  });

  it('ignores an undirected stop on the departing side of a two-way road', () => {
    const data = parseRoadData([stop(1, 0.0001), stop(2, 0.0009), { type: 'way', id: 7, nodes: [1, 2] }]);
    expect(stopsAlongRoute(data, [edge], shape)).toEqual([[0, 0.0009]]);
  });

  it('draws known lights with or without lane data, and only explicit stops', () => {
    const r = scenarioToRoute(SCENARIOS.find(s => s.id === 'missing')!);
    expect(controlPoints(r)).toEqual([{ kind: 'traffic-light', coord: r.approachCoords[0] }]);
    r.stopSigns = [r.approachCoords[1]!];
    expect(controlPoints(r)[1]).toEqual({ kind: 'stop-sign', coord: r.approachCoords[1] });
    const full = scenarioToRoute(SCENARIOS[0]!);
    expect(controlPoints(full)).toHaveLength(full.model.approaches.length);
    expect(controlPoints()).toEqual([]);
  });
});
