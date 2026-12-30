// Of the traffic lights the route passes through, how many have lane data in the routed response?
// Also split by whether the road we arrive on has 2+ lanes in our direction (where lane choice matters).
const UA = 'LaneWise-coverage-check/0.1 (personal test)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROUTES = (await import('./routes.mjs')).ROUTES;
async function getJSON(url, opts = {}) {
  for (let i = 0; i < 4; i++) { const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } }); if (r.ok) return r.json(); await sleep(4000); }
  throw new Error('failed ' + url);
}
const dist = (a, b) => { const R = 6371000, toR = Math.PI / 180; const x = (b[0] - a[0]) * toR * Math.cos(((a[1] + b[1]) / 2) * toR); const y = (b[1] - a[1]) * toR; return R * Math.hypot(x, y); };
const rows = [];
for (const [name, a, b] of ROUTES) {
  try {
    const v = await getJSON('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locations: [{ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] }], costing: 'auto', format: 'osrm' }) });
    await sleep(1500);
    const ints = v.routes[0].legs[0].steps.flatMap((s) => s.intersections).filter((i) => i.in !== undefined);
    const lons = ints.map((i) => i.location[0]), lats = ints.map((i) => i.location[1]);
    const bbox = [Math.min(...lats) - 0.001, Math.min(...lons) - 0.001, Math.max(...lats) + 0.001, Math.max(...lons) + 0.001].join(',');
    const q = `[out:json][timeout:60];node["highway"="traffic_signals"](${bbox});out;`;
    const j = await getJSON('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    await sleep(2500);
    const sig = j.elements.map((e) => [e.lon, e.lat]);
    // OSM maps big intersections with several signal nodes; one routed intersection near any signal counts once.
    const signalled = ints.filter((i) => sig.some((s) => dist(s, i.location) < 30));
    const multi = signalled.filter((i) => !i.lanes || i.lanes.length >= 2);
    const withL = signalled.filter((i) => i.lanes).length;
    rows.push({ name, signals: signalled.length, withLanes: withL });
    console.log(name, `${withL}/${signalled.length}`);
  } catch (e) { console.log(name, 'ERROR', e.message); }
}
let s = 0, w = 0; for (const r of rows) { s += r.signals; w += r.withLanes; }
console.log('\n| Route | Traffic lights on route | With lane data |\n|---|---|---|');
for (const r of rows) console.log(`| ${r.name} | ${r.signals} | ${r.withLanes} (${Math.round(100 * r.withLanes / r.signals)}%) |`);
console.log(`| **All** | ${s} | ${w} (${Math.round(100 * w / s)}%) |`);
