import { describe, expect, it } from 'vitest';
import { laneStripHtml, escapeHtml } from '../src/app/laneStrip';
import { planLanes } from '../src/lane/planner';
import { SCENARIOS } from '../src/sim/scenarios';
import { parseTurnLanes } from '../src/lane/osm';
import { loadSettings } from '../src/app/store';

describe('map text is never run as HTML', () => {
  it('a street name containing markup shows as text in the lane strip', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const route = structuredClone(SCENARIOS.find((s) => s.id === 'trap')!.route);
    for (const ap of route.approaches) ap.name = ap.name ? evil : ap.name;
    const plan = planLanes(route, 50, { carpool: false });
    const html = laneStripHtml(plan, route, 50, 'imperial');
    expect(html).not.toContain('<img');
    expect(html).toContain('&#60;img');
  });
  it('escapeHtml covers quotes too', () => {
    expect(escapeHtml(`"'<>&`)).toBe('&#34;&#39;&#60;&#62;&#38;');
  });
});

describe('untrusted data shapes', () => {
  it('odd turn:lanes values (incl. __proto__) parse to plain lanes', () => {
    const lanes = parseTurnLanes('__proto__|constructor;left|' + 'x'.repeat(50000));
    expect(lanes.map((l) => l.turns)).toEqual([['none'], ['none', 'left'], ['none']]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('saved settings with a __proto__ key do not pollute objects', () => {
    const store = new Map<string, string>([['lanewise.settings.v1', '{"__proto__":{"polluted":true},"voice":false}']]);
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => {}, removeItem: () => {} };
    const s = loadSettings();
    expect(s.voice).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
