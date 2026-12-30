// Parser tests on a saved real Valhalla response (Bellevue -> Redmond, WA; OSM data, ODbL).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseValhallaRoute, applyAccess } from '../src/providers/valhalla';
import { decodePolyline, encodePolyline, Line } from '../src/geo/geo';
import { planLanes, summarizeRoute, laneAdvice, parseTurnLanes } from '../src/lane';

const log = JSON.parse(readFileSync(new URL('./fixtures/bellevue-redmond.json', import.meta.url), 'utf8'));
const raw = log[0].res.routes[0];
const ta = log[1].res;

describe('Valhalla parser', () => {
  const r = parseValhallaRoute(raw, 't', { shape: decodePolyline(ta.shape, 6), edges: ta.edges });
  const A = r.model.approaches;
  it('builds ordered approaches with lanes, maneuvers and signal flags', () => {
    expect(A.length).toBeGreaterThan(50);
    for (let i = 1; i < A.length; i++) expect(A[i]!.distance).toBeGreaterThanOrEqual(A[i - 1]!.distance);
    expect(A.some((a) => a.isManeuver && a.lanes)).toBe(true);
    expect(A.some((a) => a.signal === true)).toBe(true);
    expect(A.every((a) => a.signal !== undefined)).toBe(true);
    expect(r.durationHasTraffic).toBe(false);
  });
  it('without enrichment, lights are unknown rather than assumed absent', () => {
    const bare = parseValhallaRoute(raw, 't');
    expect(bare.model.approaches.every((a) => a.signal === undefined)).toBe(true);
    expect(bare.enrichment.signals).toBe(false);
  });
  it('plans the whole route without crashing, mostly with data', () => {
    let full = 0, n = 0;
    for (let pos = 0; pos < r.length; pos += 100) {
      const p = planLanes(r.model, pos);
      laneAdvice(p, r.model, pos, 'imperial');
      n++; if (p.status === 'full') full++;
    }
    expect(full / n).toBeGreaterThan(0.3);
  });
  it('real data produces few "tight" warnings (duplicate junction arrays are merged)', () => {
    const s = summarizeRoute(r.model);
    const tight = s.trickySpots.filter((t) => t.kind === 'tight').length;
    expect(tight).toBeLessThanOrEqual(3);
  });
});

describe('geometry', () => {
  it('round-trips polylines and projects points', () => {
    const c = decodePolyline(raw.geometry, 6);
    expect(decodePolyline(encodePolyline(c, 6), 6)[10]).toEqual(c[10]);
    const line = new Line(c);
    const mid = line.at(line.length / 2);
    const pr = line.project(mid.p, line.length / 2 - 50);
    expect(Math.abs(pr.along - line.length / 2)).toBeLessThan(2);
    expect(pr.offset).toBeLessThan(1);
  });
});

describe('carpool lane tags', () => {
  it('applies hov:lanes when lane counts match', () => {
    const lanes = parseTurnLanes('through|through|through');
    applyAccess(lanes, { oneway: 'yes', 'hov:lanes': 'designated|yes|yes' });
    expect(lanes[0]!.access).toBe('hov');
    const two = parseTurnLanes('through|through');
    applyAccess(two, { oneway: 'yes', 'hov:lanes': 'designated|yes|yes' });
    expect(two[0]!.access).toBeUndefined();
  });
});
