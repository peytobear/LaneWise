// Live check against the public servers (not part of `npm test`). Run: npx vitest run --config vitest.live.config.ts
import { it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { ValhallaProvider } from '../src/providers/valhalla';
import { summarizeRoute, planLanes, laneAdvice } from '../src/lane';
import { ROUTES } from '../tools/routes.mjs';

it('routes a real trip and builds a lane model', async () => {
  const realFetch = globalThis.fetch;
  const log: { url: string; body: unknown; res: unknown }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const r = await realFetch(url, init);
    const text = await r.clone().text();
    try { log.push({ url: String(url), body: init?.body, res: JSON.parse(text) }); } catch {}
    return r;
  }) as typeof fetch;
  const [name, a, b] = ROUTES[1]!;
  const p = new ValhallaProvider();
  const fast = await p.route({ from: [a[1], a[0]], to: [b[1], b[0]], alternatives: true, avoidTolls: false, avoidHighways: false, carpool: false });
  const routes = await p.enrich(fast);
  globalThis.fetch = realFetch;
  writeFileSync('tests/fixtures/bellevue-redmond.json', JSON.stringify(log.map((l) => ({ url: l.url.replace(/^https:\/\/[^/]+/, ''), res: l.res }))));
  console.log(name, 'routes:', routes.length, 'enrichment:', JSON.stringify(routes[0]!.enrichment));
  for (const r of routes) {
    const s = summarizeRoute(r.model);
    console.log(r.summary, (r.length / 1609).toFixed(1), 'mi', Math.round(r.duration / 60), 'min', 'approaches', r.model.approaches.length, 'lights', s.lightsWithData + '/' + s.lightsTotal, 'turns w/ data', s.maneuversWithData + '/' + s.maneuversTotal, 'tricky', JSON.stringify(s.trickySpots.filter(t=>t.kind!=='no_data_light')));
  }
  const r = routes[0]!;
  console.log('named cross streets:', r.model.approaches.filter((x) => !x.isManeuver && x.name).length);
  for (let pos = 0; pos < r.length; pos += 400) {
    const plan = planLanes(r.model, pos);
    const adv = laneAdvice(plan, r.model, pos, 'imperial');
    console.log(Math.round(pos), plan.status, adv.primary, '|', adv.details.join(' / '));
  }
  expect(routes.length).toBeGreaterThan(0);
}, 90000);
