// Apples-to-apples lane coverage at traffic lights: Valhalla (OSM) vs Mapbox.
// Groups OSM signal nodes into one "light" per intersection (within 40 m), so big junctions count once.
// A light "has lane data" if any routed intersection within 35 m of it carries a lanes array.
// Run: node tools/coverage-compare.mjs [route-name-filter] [--mapbox]
import { ROUTES } from './routes.mjs';
try { process.loadEnvFile(new URL('../.env', import.meta.url)); } catch {}
// Mapbox only with --mapbox: its terms require a paid licence for vehicle apps, so this is a
// one-off comparison, never part of the app.
const TOKEN = process.argv.includes('--mapbox') ? process.env.MAPBOX_TOKEN || '' : '';
const UA = 'LaneWise-coverage-check/0.1 (personal test)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJSON(url, opts = {}) {
  let last;
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (r.ok) return r.json(); last = `${r.status} ${(await r.text()).slice(0, 200)}`; if (r.status === 401 || r.status === 403) break; } catch (e) { last = e.message; }
    await sleep(4000);
  }
  throw new Error(last);
}
const dist = (a, b) => { const R = 6371000, k = Math.PI / 180; return R * Math.hypot((b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k), (b[1] - a[1]) * k); };
function cluster(points, r = 40) {
  const cs = [];
  for (const p of points) { const c = cs.find((c) => dist(c[0], p) < r); c ? c.push(p) : cs.push([p]); }
  return cs;
}
function score(ints, lights) {
  // lights the route actually passes: some routed intersection within 35 m
  let passed = 0, withLanes = 0;
  for (const c of lights) {
    const near = ints.filter((i) => c.some((p) => dist(p, i.location) < 35));
    if (!near.length) continue; passed++; if (near.some((i) => i.lanes)) withLanes++;
  }
  return { passed, withLanes };
}
const ints = (route) => route.legs[0].steps.flatMap((s) => s.intersections);
const rows = [];
const ONLY = process.argv.slice(2).find((a) => !a.startsWith('--'));
for (const [name, a, b] of ROUTES.filter(([n]) => !ONLY || n.includes(ONLY))) {
  const row = { name };
  try {
    const v = await getJSON('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locations: [{ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] }], costing: 'auto', format: 'osrm' }) });
    await sleep(1500);
    let mb = null;
    if (TOKEN) {
      mb = await getJSON(`https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${a[1]},${a[0]};${b[1]},${b[0]}?steps=true&overview=false&access_token=${TOKEN}`);
      await sleep(300);
    }
    const all = [...ints(v.routes[0]), ...(mb ? ints(mb.routes[0]) : [])];
    const lons = all.map((i) => i.location[0]), lats = all.map((i) => i.location[1]);
    const bbox = [Math.min(...lats) - 0.001, Math.min(...lons) - 0.001, Math.max(...lats) + 0.001, Math.max(...lons) + 0.001].join(',');
    const q = `[out:json][timeout:60];node["highway"="traffic_signals"](${bbox});out;`;
    let j, err;
    for (const host of OVERPASS) { try { j = await getJSON(host, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); break; } catch (e) { err = e; } }
    if (!j) throw err;
    await sleep(2500);
    const lights = cluster(j.elements.map((e) => [e.lon, e.lat]));
    row.v = score(ints(v.routes[0]), lights);
    if (mb) {
      row.m = score(ints(mb.routes[0]), lights);
      const mi = ints(mb.routes[0]);
      row.mSig = { flagged: mi.filter((i) => i.traffic_signal).length, flaggedLanes: mi.filter((i) => i.traffic_signal && i.lanes).length };
    }
    rows.push(row); console.log(JSON.stringify(row));
  } catch (e) { console.log(name, 'ERROR', e.message); }
}
const pct = (a, b) => (b ? `${a}/${b} (${Math.round((100 * a) / b)}%)` : 'n/a');
const sum = (k, f) => rows.reduce((s, r) => s + (r[k] ? r[k][f] : 0), 0);
console.log(`\n| Route | Valhalla (OSM) | Mapbox | Mapbox, its own signal flags |\n|---|---|---|---|`);
for (const r of rows) console.log(`| ${r.name} | ${pct(r.v.withLanes, r.v.passed)} | ${r.m ? pct(r.m.withLanes, r.m.passed) : 'no token'} | ${r.mSig ? pct(r.mSig.flaggedLanes, r.mSig.flagged) : '-'} |`);
console.log(`| **All** | ${pct(sum('v', 'withLanes'), sum('v', 'passed'))} | ${TOKEN ? pct(sum('m', 'withLanes'), sum('m', 'passed')) : 'no token'} | ${TOKEN ? pct(sum('mSig', 'flaggedLanes'), sum('mSig', 'flagged')) : '-'} |`);
