// Lane-data coverage check on real routes. Run: node tools/coverage.mjs
// Uses FOSSGIS Valhalla (OSRM-format output), the OSRM demo server, and Overpass for raw OSM tags.
// Paced to stay well under the public servers' 1 req/s limits.
const UA = 'LaneWise-coverage-check/0.1 (personal test)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { ROUTES } = await import('./routes.mjs');
const ROUTES_UNUSED = [
  ['Seattle: Downtown -> Fremont', [47.6080, -122.3355], [47.6510, -122.3500]],
  ['Seattle: Bellevue -> Redmond (arterials)', [47.6150, -122.2010], [47.6740, -122.1215]],
  ['Austin: Downtown -> The Domain', [30.2672, -97.7431], [30.4020, -97.7250]],
  ['Chicago: Loop -> Wicker Park', [41.8810, -87.6290], [41.9088, -87.6796]],
  ['Los Angeles: Santa Monica -> Culver City', [34.0195, -118.4912], [34.0211, -118.3965]],
  ['Houston: Galleria -> Downtown', [29.7390, -95.4620], [29.7604, -95.3698]],
  ['Phoenix: Tempe -> Scottsdale', [33.4255, -111.9400], [33.4942, -111.9261]],
  ['Atlanta suburb: Marietta -> Smyrna', [33.9526, -84.5499], [33.8840, -84.5144]],
  ['Columbus OH: Downtown -> Easton', [39.9612, -82.9988], [40.0506, -82.9152]],
  ['Boston: Back Bay -> Cambridge', [42.3503, -71.0810], [42.3736, -71.1190]],
  ['Berlin: Mitte -> Charlottenburg', [52.5200, 13.4050], [52.5050, 13.3040]],
];
async function getJSON(url, opts = {}) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
    if (r.ok) return r.json();
    await sleep(3000);
  }
  throw new Error('failed ' + url);
}
function countLanes(steps) {
  let all = 0, withLanes = 0, decision = 0, decisionLanes = 0;
  for (const s of steps) for (const [k, i] of s.intersections.entries()) {
    all++; if (i.lanes) withLanes++;
    // a "decision" intersection: 3+ roads meet (a real junction, not a shape point)
    if ((i.bearings?.length ?? 0) >= 3) { decision++; if (i.lanes) decisionLanes++; }
  }
  return { all, withLanes, decision, decisionLanes };
}
async function overpassTags(wayIds) {
  const q = `[out:json][timeout:60];way(id:${wayIds.join(',')});out tags;`;
  const j = await getJSON('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const m = new Map(); for (const e of j.elements) m.set(e.id, e.tags || {}); return m;
}
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : 'n/a');
const out = [];
for (const [name, a, b] of ROUTES) {
  try {
    const body = { locations: [{ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] }], costing: 'auto', format: 'osrm', shape_format: 'polyline6' };
    const v = await getJSON('https://valhalla1.openstreetmap.de/route', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    await sleep(1500);
    const vr = v.routes[0]; const vc = countLanes(vr.legs[0].steps);
    const o = await getJSON(`https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?steps=true&overview=false`);
    await sleep(1500);
    const oc = countLanes(o.routes[0].legs[0].steps);
    // Raw OSM tags by distance: map route onto ways with trace_attributes
    const ta = await getJSON('https://valhalla1.openstreetmap.de/trace_attributes', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ encoded_polyline: vr.geometry, shape_match: 'edge_walk', costing: 'auto', filters: { attributes: ['edge.way_id', 'edge.length', 'edge.lane_count'], action: 'include' } }) });
    await sleep(1500);
    const edges = ta.edges || [];
    const ids = [...new Set(edges.map((e) => e.way_id))];
    const tags = await overpassTags(ids);
    await sleep(2000);
    let len = 0, lenLanes = 0, lenTurn = 0;
    for (const e of edges) { const t = tags.get(e.way_id) || {}; len += e.length; if (t.lanes || t['lanes:forward'] || t['lanes:backward']) lenLanes += e.length; if (Object.keys(t).some((k) => k.startsWith('turn:lanes'))) lenTurn += e.length; }
    const row = { name, km: (vr.distance / 1000).toFixed(1),
      valhalla: `${vc.decisionLanes}/${vc.decision} junctions (${pct(vc.decisionLanes, vc.decision)})`,
      osrm: `${oc.decisionLanes}/${oc.decision} junctions (${pct(oc.decisionLanes, oc.decision)})`,
      osmLanesTag: pct(lenLanes, len), osmTurnLanesTag: pct(lenTurn, len) };
    out.push(row); console.log(JSON.stringify(row));
  } catch (e) { console.log(name, 'ERROR', e.message); }
}
console.log('\n| Route | km | Valhalla junctions w/ lanes | OSRM junctions w/ lanes | route length with `lanes` tag | with `turn:lanes` tag |\n|---|---|---|---|---|---|');
for (const r of out) console.log(`| ${r.name} | ${r.km} | ${r.valhalla} | ${r.osrm} | ${r.osmLanesTag} | ${r.osmTurnLanesTag} |`);
