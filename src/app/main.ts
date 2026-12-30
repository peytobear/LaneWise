import './styles.css';
import type { LonLat } from '../geo/geo';
import { bearing, haversine } from '../geo/geo';
import { summarizeRoute } from '../lane/planner';
import { maneuverPhrase, shortDistance, type Units } from '../lane/phrasing';
import { PhotonProvider } from '../providers/photon';
import type { NavRoute, Place } from '../providers/types';
import { speedLimitAt } from '../providers/types';
import { ValhallaProvider } from '../providers/valhalla';
import { SCENARIOS } from '../sim/scenarios';
import { DriveSimulator, type Fix } from '../sim/simulator';
import { scenarioToRoute } from '../sim/synthetic';
import { arrowSvg } from './arrows';
import { escapeHtml, renderLaneStrip } from './laneStrip';
import { MapView, type Spot } from './map';
import { NavSession, type NavUpdate } from './nav';
import { addRecent, clearLastLocation, loadLastLocation, loadPlaces, loadSettings, resolveUnits, saveLastLocation, saveSettings, savePlaces, type Settings } from './store';
import { Voice } from './voice';
import { isNativeApp, keepScreenOn, watchLocation } from './native';
import { playIntro } from './scene';
import { forecastUtterances } from './natural/forecast';
import type { Flyover } from './flyover';
import { closeMenus, handoff, initSegmented, openMenu, showSkeleton, type MenuItem } from './motion';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = escapeHtml;

// ---- Providers (swap here) -------------------------------------------------------------
const routing = new ValhallaProvider(import.meta.env.VITE_VALHALLA_URL || undefined);
const geocoder = new PhotonProvider(import.meta.env.VITE_PHOTON_URL || undefined);

let settings: Settings = loadSettings();
let units: Units = resolveUnits(settings);
const voice = new Voice();
voice.enabled = settings.voice;
voice.preferred = settings.voiceName;
voice.pick();
voice.onVoicesChanged = () => fillVoices();

// ---- Natural voice ------------------------------------------------------------------------
// Loaded only when turned on in Settings: the engine and the model are large.
let natural: import('./natural/natural').NaturalVoice | null = null;
let naturalNotice = '';
async function setNatural(on: boolean) {
  if (!on) { natural?.disable(); voice.useNatural(null); renderNatural(); return; }
  const { NaturalVoice } = await import('./natural/natural');
  if (!natural) {
    natural = new NaturalVoice();
    natural.onStatus = renderNatural;
  }
  natural.voiceId = settings.naturalVoiceId;
  voice.useNatural(natural);
  natural.enable();
  renderNatural();
}
function renderNatural() {
  $('natural-box').hidden = !settings.naturalVoice;
  const n = natural, prog = $('natural-progress');
  prog.hidden = !(n && n.status === 'downloading');
  if (n) prog.style.setProperty('--p', String(n.progress));
  $('natural-status').textContent = naturalNotice ? naturalNotice
    : !n || n.status === 'off' ? ''
    : n.status === 'downloading' ? `Downloading the voice… ${Math.round(n.progress * 100)}%. Directions use the current voice until it's ready.`
    : n.status === 'loading' ? 'Getting the voice ready…'
    : n.status === 'ready' ? 'Ready. Upcoming directions are prepared ahead of time; if one isn\'t ready in time, the current voice says it, so you\'re never late.'
    : `Couldn't load the natural voice (${n.error}). Directions use the current voice.`;
}
const lastLocation = loadLastLocation();
const mapView = new MapView($('map'), lastLocation ?? undefined);

// ---- State ------------------------------------------------------------------------------
let here: { coord: LonLat; accuracy: number } | null = null;
let origin: Place | null = null; // null = current location
/** True while the search box is choosing a starting point instead of a destination. */
let pickingOrigin = false;
let destination: Place | null = null;
let routes: NavRoute[] = [];
let selected = 0;
let isDemo = false;
let session: NavSession | null = null;
let sim: DriveSimulator | null = null;
let stopGps: (() => void) | null = null;
let releaseScreen: (() => void) | null = null;
let lastFix: Fix | null = null;
let routeRequest = 0;
/** Routes are shown; their lane details are still being looked up. */
let enriching = false;

// ---- Theme ------------------------------------------------------------------------------
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  mapView.setTheme(dark);
}
darkQuery.addEventListener('change', applyTheme);
applyTheme();

// ---- Screens ----------------------------------------------------------------------------
type ScreenName = 'search' | 'preview' | 'drive' | 'settings';
function show(name: ScreenName) {
  closeMenus();
  if (name !== 'search') collapseSearch();
  for (const s of ['search', 'preview', 'drive', 'settings'] as const) $(`screen-${s}`).hidden = s !== name;
  setTimeout(() => mapView.resize(), 0);
}

// ---- Location ---------------------------------------------------------------------------
/** The main screen stays quiet: this line only appears when there's a location problem. */
function locStatus(text: string) { const el = $('loc-status'); el.textContent = text; el.hidden = !text; }

function locate() {
  if (!('geolocation' in navigator)) { locStatus('This browser has no location access.'); return; }
  if (!window.isSecureContext) { locStatus('Location needs HTTPS. See the README for opening LaneWise on your phone.'); return; }
  if (lastLocation) here = { coord: lastLocation, accuracy: 2000 }; // good enough to search nearby right away
  const got = (p: GeolocationPosition) => {
    const first = !here || here.accuracy > 1000;
    here = { coord: [p.coords.longitude, p.coords.latitude], accuracy: p.coords.accuracy };
    saveLastLocation(here.coord);
    skyLocation = here.coord;
    flyover?.setLocation(skyLocation);
    locStatus('');
    if (first && !$<HTMLInputElement>('search').value.trim()) renderQuick(); // show distances to recents
    if (!routes.length && (first || !lastLocation)) mapView.map.jumpTo({ center: here.coord, zoom: 13 });
    mapView.showMe(here.coord, 0);
  };
  // A quick cached/coarse fix first (usually instant), then a precise one.
  navigator.geolocation.getCurrentPosition(got, () => {}, { enableHighAccuracy: false, timeout: 4000, maximumAge: 10 * 60 * 1000 });
  navigator.geolocation.getCurrentPosition(
    got,
    (e) => { if (!here || here.accuracy >= 2000) locStatus(e.code === 1 ? 'Location is off for LaneWise, so routes need a starting point: tap “From” above.' : 'Could not get your location.'); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
  );
}

// ---- Search -----------------------------------------------------------------------------
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchCtl: AbortController | null = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $<HTMLInputElement>('search').value.trim();
  if (q.length < 3) { searchCtl?.abort(); $('results').innerHTML = ''; handoff($('results')); $('quick').hidden = false; return; }
  if (!$('results').dataset.skeleton) showSkeleton($('results'), 'row', 4);
  $('quick').hidden = true;
  searchTimer = setTimeout(() => runSearch(q), 400);
});

// Search expand: focusing the box folds the title bar away and shows Cancel.
const searchScreen = $('screen-search');
$('search').addEventListener('focus', () => { searchScreen.classList.add('searching'); $('btn-search-cancel').removeAttribute('aria-hidden'); });
$('search').addEventListener('blur', () => {
  // Leave it open while there's a query (the user may be scrolling results).
  setTimeout(() => { if (!$<HTMLInputElement>('search').value.trim() && document.activeElement !== $('search')) collapseSearch(); }, 120);
});
$('btn-search-cancel').addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus until the click lands
$('btn-search-cancel').addEventListener('click', () => {
  stopPickingOrigin();
  const input = $<HTMLInputElement>('search');
  input.value = '';
  input.dispatchEvent(new Event('input'));
  input.blur();
  collapseSearch();
});
function collapseSearch() { searchScreen.classList.remove('searching'); $('btn-search-cancel').setAttribute('aria-hidden', 'true'); stopPickingOrigin(); }
/** Searches stay within this distance of you unless you ask for everywhere. */
const LOCAL_KM = 150;
async function runSearch(q: string, everywhere = false) {
  searchCtl?.abort();
  searchCtl = new AbortController();
  try {
    const near = here?.coord ?? (mapView.map.getZoom() > 8 ? (mapView.map.getCenter().toArray() as LonLat) : undefined);
    let res = await geocoder.search(q, near, searchCtl.signal, near && !everywhere ? LOCAL_KM : undefined);
    let widened = everywhere || !near;
    if (res.length === 0 && !widened) { res = await geocoder.search(q, near, searchCtl.signal); widened = true; }
    $('quick').hidden = true;
    $('results').innerHTML = res.length ? '' : '<li class="muted small">No places found.</li>';
    for (const p of res) $('results').append(placeRow(p));
    handoff($('results'));
    if (!widened) {
      const li = document.createElement('li');
      li.innerHTML = `<button class="main"><span class="sub">Showing places near you. Going farther?</span><strong>Search all areas for “${esc(q)}”</strong></button>`;
      li.querySelector('button')!.addEventListener('click', () => runSearch(q, true));
      $('results').append(li);
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') { $('results').innerHTML = `<li class="muted small">Search failed: ${esc(String((e as Error).message))}</li>`; handoff($('results')); }
  }
}

function placeRow(p: Place): HTMLLIElement {
  const li = document.createElement('li');
  const dist = here ? ` · ${shortDistance(haversine(here.coord, p.coord), units)}` : '';
  li.innerHTML = `<button class="main">${esc(p.name)}<span class="sub">${esc(p.detail)}${dist}</span></button>`;
  li.querySelector('button')!.addEventListener('click', () => choosePlace(p));
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'more-btn';
  more.textContent = '⋯';
  more.setAttribute('aria-label', `More for ${p.name}`);
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  more.addEventListener('click', () => {
    const items: MenuItem[] = [{ label: 'Start from here', action: () => setOrigin(p) }];
    if (loadPlaces().recent.some((x) => samePlace(x, p))) {
      items.push({ label: 'Remove from recents', danger: true, action: () => { const s = loadPlaces(); s.recent = s.recent.filter((x) => !samePlace(x, p)); savePlaces(s); renderQuick(); } });
    }
    openMenu(more, items);
  });
  li.append(more);
  return li;
}
const samePlace = (a: Place, b: Place) => a.name === b.name && Math.abs(a.coord[0] - b.coord[0]) < 1e-5 && Math.abs(a.coord[1] - b.coord[1]) < 1e-5;

function setOrigin(p: Place | null) {
  origin = p;
  stopPickingOrigin();
}

/** The "From" button: shows where routes start and opens the start-point menu. */
function renderFrom() {
  const chip = $('from-chip');
  const label = pickingOrigin ? 'search below…' : origin ? origin.name : 'Current location';
  $('from-label').textContent = label;
  chip.classList.toggle('custom', !!origin);
  chip.classList.toggle('picking', pickingOrigin);
  chip.setAttribute('aria-label', `Starting point: ${label}. Change starting point`);
}

function startPickingOrigin() {
  pickingOrigin = true;
  const input = $<HTMLInputElement>('search');
  input.placeholder = 'Search for a starting point';
  input.value = '';
  input.dispatchEvent(new Event('input'));
  renderFrom();
  input.focus();
}

function stopPickingOrigin() {
  if (!pickingOrigin && $<HTMLInputElement>('search').placeholder === 'Where to?') { renderFrom(); return; }
  pickingOrigin = false;
  $<HTMLInputElement>('search').placeholder = 'Where to?';
  renderFrom();
}

function renderQuick() {
  const { recent } = loadPlaces();
  $('recent-title').hidden = recent.length === 0;
  $('recent').innerHTML = '';
  for (const p of recent) $('recent').append(placeRow(p));
}

$('from-chip').addEventListener('click', () => {
  const tick = (on: boolean, s: string) => (on ? `✓  ${s}` : s);
  const items: MenuItem[] = [{ label: tick(!origin, 'Current location'), action: () => setOrigin(null) }];
  for (const p of loadPlaces().recent.slice(0, 3)) items.push({ label: tick(!!origin && samePlace(origin, p), p.name), action: () => setOrigin(p) });
  if (origin && !loadPlaces().recent.slice(0, 3).some((p) => samePlace(origin!, p))) items.push({ label: tick(true, origin.name), action: () => {} });
  items.push({ label: 'Choose a starting point…', action: startPickingOrigin });
  openMenu($('from-chip'), items);
});

function choosePlace(p: Place) {
  if (pickingOrigin) {
    // This search was for a starting point: set it and go back to "Where to?".
    setOrigin(p);
    const input = $<HTMLInputElement>('search');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    input.focus();
    return;
  }
  addRecent(p);
  destination = p;
  planRoutes();
}

// ---- Route preview ----------------------------------------------------------------------
async function planRoutes() {
  if (!destination) return;
  isDemo = false;
  mapView.setBlank(false);
  const from = origin?.coord ?? here?.coord;
  show('preview');
  $('dest-name').textContent = destination.name;
  $('dest-detail').textContent = destination.detail;
  $('route-options').innerHTML = '';
  $('route-lanes').innerHTML = '';
  if (!from) {
    $('route-status').textContent = 'Need a start point: allow location access, or tap “From” on the search screen to pick one.';
    $<HTMLButtonElement>('btn-start').disabled = true; $<HTMLButtonElement>('btn-simulate').disabled = true;
    return;
  }
  $('route-status').textContent = '';
  showSkeleton($('route-options'), 'card', 3);
  showSkeleton($('route-lanes'), 'line', 2);
  const req = ++routeRequest;
  try {
    routes = await routing.route({ from, to: destination.coord, alternatives: true, avoidTolls: settings.avoidTolls, avoidHighways: settings.avoidHighways, carpool: settings.carpool });
    if (req !== routeRequest) return;
    selected = 0;
    enriching = !!routing.enrich;
    $('route-status').textContent = '';
    renderPreview();
    mapView.fit(routes.flatMap((r) => r.coords));
  } catch (e) {
    $('route-status').textContent = `Couldn't get a route: ${(e as Error).message}`;
    $('route-options').innerHTML = ''; $('route-lanes').innerHTML = '';
    handoff($('route-options')); handoff($('route-lanes'));
    return;
  }
  // Second step: lane details (lights, street names, carpool lanes), filled in when they arrive.
  if (!routing.enrich) return;
  const enriched = await routing.enrich(routes).catch(() => null);
  if (req !== routeRequest) return;
  enriching = false;
  if (!enriched) { renderPreview(); return; }
  routes = enriched;
  const live = session ? enriched.find((r) => r.id === session!.route.id) : undefined;
  if (live) session!.upgradeRoute(live);
  else if (!session) renderPreview();
}

function openDemo(id: string) {
  const sc = SCENARIOS.find((s) => s.id === id)!;
  isDemo = true;
  mapView.setBlank(true);
  routes = [scenarioToRoute(sc)];
  selected = 0;
  destination = { id: sc.id, name: `Demo: ${sc.title}`, detail: 'Synthetic route. Street names are made up.', coord: routes[0]!.coords[routes[0]!.coords.length - 1]! };
  show('preview');
  $('dest-name').textContent = destination.name;
  $('dest-detail').textContent = destination.detail;
  $('route-status').textContent = sc.description;
  renderPreview();
  setTimeout(() => mapView.fit(routes[0]!.coords, 80), 300);
}

function fmtDuration(s: number) {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function renderPreview() {
  const list = $('route-options');
  list.innerHTML = '';
  routes.forEach((r, i) => {
    const s = summarizeRoute(r.model, { carpool: settings.carpool, warnFactor: settings.warnFactor });
    const traps = s.trickySpots.filter((t) => t.kind === 'trap').length;
    const li = document.createElement('li');
    li.innerHTML = `<button class="${i === selected ? 'sel' : ''}">
      <span class="dur">${fmtDuration(r.duration)}</span>
      <span>${shortDistance(r.length, units)} · ${r.durationHasTraffic ? 'with traffic' : 'without traffic'}</span>
      <span class="muted small">${esc(r.summary || 'Route ' + (i + 1))}${traps && !enriching ? ` · <span style="color:var(--bad)">${traps} trap lane${traps > 1 ? 's' : ''}</span>` : ''}</span></button>`;
    li.querySelector('button')!.addEventListener('click', () => { selected = i; renderPreview(); });
    list.append(li);
  });
  const r = routes[selected];
  if (!r) return;
  const s = summarizeRoute(r.model, { carpool: settings.carpool, warnFactor: settings.warnFactor });
  const traps = s.trickySpots.filter((t) => t.kind === 'trap').length;
  const tight = s.trickySpots.filter((t) => t.kind === 'tight').length;
  if (enriching) {
    // Lane details are still being looked up: placeholders that hand off when they arrive.
    handoff(list);
    if (!$('route-lanes').dataset.skeleton) showSkeleton($('route-lanes'), 'line', 2);
    $('route-lanes').setAttribute('aria-label', 'Checking lane details along the route');
  }
  const lines = enriching ? [] : [
    `Lane info: <strong>${s.lightsWithData} of ${s.lightsTotal}</strong> lights, <strong>${s.maneuversWithData} of ${s.maneuversTotal}</strong> turns.`,
    traps ? `<span class="warn">${traps} spot${traps > 1 ? 's' : ''} where a lane turns off before your turn</span> (red on the map).` : '',
    tight ? `${tight} tight lane change${tight > 1 ? 's' : ''} (orange).` : '',
    !r.enrichment.signals ? 'Couldn\'t check where the traffic lights are, so lane confidence is lower.' : '',
    !r.enrichment.laneAccess && !isDemo ? 'Couldn\'t check for carpool or bus lanes on this route.' : '',
  ].filter(Boolean);
  if (!enriching) {
    $('route-lanes').removeAttribute('aria-label');
    $('route-lanes').innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
    handoff($('route-lanes'));
  }
  handoff(list);
  const spots: Spot[] = s.trickySpots.map((t) => ({ coord: r.approachCoords[t.approachIndex]!, kind: t.kind }));
  if (isDemo) r.model.approaches.forEach((a, i) => a.name && spots.push({ coord: r.approachCoords[i]!, kind: 'label', text: a.name }));
  mapView.showRoutes(routes, selected, spots);
  // Get the first directions ready while you're still looking at the route.
  if (routes[selected]) prefetchSpeech({ route: routes[selected]!, state: { pos: 0 }, fix: { speed: 13.4 } }, false);
  $<HTMLButtonElement>('btn-start').disabled = isDemo;
  $<HTMLButtonElement>('btn-start').title = isDemo ? 'Demos play in the simulator' : '';
  $<HTMLButtonElement>('btn-simulate').disabled = false;
}

$('map').addEventListener('pickroute', (e) => { selected = (e as CustomEvent<number>).detail; renderPreview(); });
$('btn-back').addEventListener('click', () => { routeRequest++; enriching = false; routes = []; mapView.showRoutes([], 0, []); mapView.setBlank(false); show('search'); });
$('btn-start').addEventListener('click', () => startDrive(false));
$('btn-simulate').addEventListener('click', () => startDrive(true));

// ---- Driving ----------------------------------------------------------------------------
async function startDrive(simulate: boolean) {
  const r = routes[selected];
  if (!r || !destination) return;
  voice.unlock(); // must happen inside the tap
  voice.enabled = settings.voice;
  show('drive');
  $('sim-controls').hidden = !simulate;
  $('btn-sim-miss').hidden = isDemo; // demos have no real roads to reroute on
  $('btn-sim-speed').textContent = '1×';
  $('btn-sim-pause').textContent = 'Pause';
  $('btn-mute').textContent = voice.enabled ? '🔊' : '🔇';
  $('btn-mute').setAttribute('aria-label', voice.enabled ? 'Mute voice' : 'Unmute voice');
  $('btn-mute').setAttribute('aria-pressed', String(!voice.enabled));
  mapView.showRoutes([r], 0, summarizeRoute(r.model, settings).trickySpots.map((t) => ({ coord: r.approachCoords[t.approachIndex]!, kind: t.kind })));
  mapView.following = true;
  mapView.setDriving(true);
  lastPrefetch = -1e9;
  lastSky = 0;
  updateDriveInsets();
  $('btn-recenter').hidden = true;
  session = new NavSession(r, destination.coord, {
    units, carpool: settings.carpool, warnFactor: settings.warnFactor, quickTurnGap: 600,
    avoidTolls: settings.avoidTolls, avoidHighways: settings.avoidHighways,
  }, isDemo ? null : routing, {
    onUpdate: renderDrive,
    onSay: (u) => voice.say(u),
    onRerouted: (nr) => { mapView.showRoutes([nr], 0, []); sim?.follow(nr); lastPrefetch = -1e9; },
    onUpgraded: (nr) => { mapView.showRoutes([nr], 0, summarizeRoute(nr.model, settings).trickySpots.map((t) => ({ coord: nr.approachCoords[t.approachIndex]!, kind: t.kind }))); },
    onRerouteFailed: () => banner('Couldn\'t reroute. Trying again shortly.'),
  });
  await keepAwake();
  if (simulate) {
    sim = new DriveSimulator(r, (f) => { lastFix = f; session?.handleFix(f); }, () => banner('Demo finished.'));
    sim.start();
  } else {
    startGps();
  }
}

function startGps() {
  let prev: { coord: LonLat; t: number } | null = null;
  stopGps = watchLocation(
    (p) => {
      const coord: LonLat = [p.lon, p.lat];
      let speed = p.speed ?? NaN;
      let heading = p.heading ?? NaN;
      if (heading < 0) heading = NaN; // iOS reports -1 when it doesn't know
      if (speed < 0) speed = NaN;
      if (prev) {
        const d = haversine(prev.coord, coord), dt = (p.time - prev.t) / 1000;
        if (!Number.isFinite(speed) && dt > 0) speed = d / dt;
        if (!Number.isFinite(heading) && d > 3) heading = bearing(prev.coord, coord);
      }
      prev = { coord, t: p.time };
      const f: Fix = { coord, speed: Number.isFinite(speed) ? speed : 0, heading: Number.isFinite(heading) ? heading : lastFix?.heading ?? 0, accuracy: p.accuracy, time: p.time };
      lastFix = f;
      session?.handleFix(f);
      if (p.accuracy > 50) banner(`Weak GPS (±${Math.round(p.accuracy)} m)`, 4000);
    },
    (denied) => banner(denied ? 'LaneWise needs location access. Turn it on in Settings → LaneWise → Location.' : 'Lost GPS. Guidance will resume when it comes back.'),
  );
}

let bannerTimer: ReturnType<typeof setTimeout> | undefined;
function banner(text: string, ms = 6000) {
  const b = $('banner');
  b.textContent = text; b.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => (b.hidden = true), ms);
}

let lastRender = 0;
/** Natural voice: prepare what's coming up on the route, nearest first. */
let lastPrefetch = 0;
function prefetchSpeech(u: Pick<NavUpdate, 'route'> & { state: { pos: number }; fix: { speed: number } }, moving = true) {
  if (!natural || !voice.enabled) return;
  lastPrefetch = performance.now();
  const opts = { units, carpool: settings.carpool, warnFactor: settings.warnFactor, quickTurnGap: 600 };
  // Nearest few only: a phone makes a line in a few seconds, so the closest ones come first.
  natural.prefetch(forecastUtterances(u.route.model, u.state.pos, u.fix.speed, opts).slice(0, 12), moving);
}

function renderDrive(u: NavUpdate) {
  const { state } = u;
  if (performance.now() - lastPrefetch > 3000) prefetchSpeech(u);
  const m = state.nextManeuver;
  if (state.arrived) {
    $('man-icon').innerHTML = '🏁';
    $('man-dist').textContent = 'Arrived';
    $('man-road').textContent = destination?.name ?? '';
  } else if (m) {
    $('man-icon').innerHTML = arrowSvg([m.movement]);
    $('man-dist').textContent = shortDistance(state.distanceToManeuver, units);
    $('man-road').textContent = m.name || maneuverPhrase(m);
  } else {
    $('man-icon').innerHTML = arrowSvg(['straight']);
    $('man-dist').textContent = shortDistance(u.distanceLeft, units);
    $('man-road').textContent = 'to destination';
  }
  renderLaneStrip($('lanes'), state.plan, u.route.model, state.pos, units);
  $('advice-primary').textContent = state.tooLateForLane ? 'If you can\'t get over, keep going.' : state.advice.primary;
  $('advice-details').innerHTML = state.advice.details.slice(0, 3).map((d) => `<div>${esc(d)}</div>`).join('');
  if (u.rerouting) banner('Rerouting…', 3000);
  else if (u.offRoute && isDemo) banner('Off route (demo can\'t reroute)', 3000);

  const eta = new Date(Date.now() + u.timeLeft * 1000);
  $('st-eta').textContent = eta.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('st-eta-label').textContent = 'arrival';
  $('st-left').textContent = fmtDuration(u.timeLeft);
  $('st-dist').textContent = shortDistance(u.distanceLeft, units);
  const sp = units === 'imperial' ? u.fix.speed * 2.23694 : u.fix.speed * 3.6;
  renderSpeed(sp, speedLimitAt(u.route.speedLimits, state.pos), units === 'imperial');

  const now = performance.now();
  if (now - lastSky > 60000) { mapView.updateSky(u.snapped); lastSky = now; }
  mapView.follow(u.snapped, u.heading, now - lastRender, u.fix.speed);
  lastRender = now;
}

/** Your speed in a ring that fills towards the posted limit; red and pulsing when over. */
let lastSky = 0;
function renderSpeed(speed: number, limitKmh: number | null, mph: boolean) {
  const shown = Math.round(speed);
  $('st-speed').textContent = String(shown);
  $('st-speed-unit').textContent = mph ? 'mph' : 'km/h';
  const box = $('speedo'), sign = $('limit');
  // OSM stores limits in km/h; US limits come back as e.g. 56 for 35 mph, so round to 5 mph.
  const limit = limitKmh == null ? null : mph ? Math.round(limitKmh / 1.609344 / 5) * 5 : Math.round(limitKmh);
  const over = limit != null && shown > limit + (mph ? 2 : 3);
  box.classList.toggle('has-limit', limit != null);
  box.classList.toggle('over', over);
  box.classList.toggle('near', limit != null && !over && shown > limit - (mph ? 3 : 5));
  box.style.setProperty('--p', limit ? String(Math.min(1, speed / limit)) : '0');
  const unitWords = mph ? 'miles per hour' : 'kilometres per hour';
  if (limit == null) { sign.hidden = true; box.setAttribute('aria-label', `Speed ${shown} ${unitWords}`); return; }
  if (sign.hidden || $('limit-val').textContent !== String(limit)) {
    sign.hidden = false;
    sign.className = 'limit ' + (mph ? 'us' : 'round');
    $('limit-val').textContent = String(limit);
    sign.style.animation = 'none'; void sign.offsetWidth; sign.style.animation = ''; // replay the pop-in
  }
  box.setAttribute('aria-label', `Speed ${shown}, limit ${limit} ${unitWords}`);
}

// Tell the map how much of the screen the driving panels cover, so the car sits just above
// the bottom bar and the route ahead fills the rest.
const updateDriveInsets = () => mapView.setInsets($('screen-drive').querySelector<HTMLElement>('.drive-top')!.offsetHeight, $('screen-drive').querySelector<HTMLElement>('.drive-bottom')!.offsetHeight);
new ResizeObserver(updateDriveInsets).observe($('screen-drive').querySelector('.drive-top')!);
new ResizeObserver(updateDriveInsets).observe($('screen-drive').querySelector('.drive-bottom')!);

$('map').addEventListener('unfollow', () => { if (session) $('btn-recenter').hidden = false; });
$('btn-recenter').addEventListener('click', () => { mapView.following = true; $('btn-recenter').hidden = true; });
$('btn-mute').addEventListener('click', () => {
  voice.enabled = !voice.enabled;
  if (!voice.enabled) voice.stop();
  $('btn-mute').textContent = voice.enabled ? '🔊' : '🔇';
  $('btn-mute').setAttribute('aria-label', voice.enabled ? 'Mute voice' : 'Unmute voice');
  $('btn-mute').setAttribute('aria-pressed', String(!voice.enabled));
});
$('btn-sim-pause').addEventListener('click', () => { if (!sim) return; sim.paused = !sim.paused; $('btn-sim-pause').textContent = sim.paused ? 'Resume' : 'Pause'; });
$('btn-sim-speed').addEventListener('click', () => {
  if (!sim) return;
  sim.speedUp = sim.speedUp >= 8 ? 1 : sim.speedUp * 2;
  $('btn-sim-speed').textContent = `${sim.speedUp}×`;
});
$('btn-sim-miss').addEventListener('click', () => { sim?.missNextTurn(); banner('Simulator will drive straight past the next turn.', 3000); });
$('btn-end').addEventListener('click', endDrive);

function endDrive() {
  sim?.stop(); sim = null;
  stopGps?.(); stopGps = null;
  session?.end(); session = null;
  voice.stop();
  releaseScreen?.(); releaseScreen = null;
  mapView.following = false;
  mapView.setDriving(false);
  mapView.resetView();
  show('preview');
  renderPreview();
  mapView.fit(routes[selected]?.coords ?? []);
}

async function keepAwake() {
  releaseScreen?.();
  releaseScreen = await keepScreenOn();
}

// ---- Settings ---------------------------------------------------------------------------
const form = $<HTMLFormElement>('settings-form');
function fillVoices() {
  const sel = $<HTMLSelectElement>('voice-select');
  const opts = voice.options();
  sel.innerHTML = '<option value="">Most natural available</option>' + opts.map((o) => `<option value="${esc(o.name)}">${esc(o.label)}</option>`).join('');
  sel.value = settings.voiceName && opts.some((o) => o.name === settings.voiceName) ? settings.voiceName : '';
  const ua = navigator.userAgent;
  $('voice-hint').textContent = !voice.available ? 'This browser has no speech.'
    : voice.currentScore >= 70 ? `Using ${voice.currentName.replace(/^Microsoft /, '').replace(/ - English.*$/, '')}.`
    : isNativeApp ? 'For a Siri-like voice: iPhone Settings → Accessibility → Spoken Content → Voices → English, download a "Premium" voice (e.g. Ava or Zoe), then reopen LaneWise. Apple doesn\'t let any other app use Siri\'s own voice.'
    : /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'On iPhone, web apps can only use the voices built into iOS. Downloaded Enhanced and Premium voices (like Ava) don\'t appear here; that\'s an Apple limit. Pick the one you like best above and tap Test. The installed LaneWise app can use Premium voices.'
    : /Macintosh/.test(ua) ? 'Safari only offers the voices built into macOS here; downloaded Premium voices don\'t appear. Chrome on Mac adds "Google US English".'
    : /Android/.test(ua) ? 'For the Google Maps voice: Android Settings → Text-to-speech → choose "Speech Services by Google" and install a high-quality English voice.'
    : /Edg\//.test(ua) ? 'Edge normally offers natural voices; if none are listed, check your internet connection.'
    : 'For the most natural voices on Windows, open LaneWise in Microsoft Edge (its "Natural" voices), or in Chrome pick "Google US English".';
}
$('btn-voice-test').addEventListener('click', () => { voice.unlock(); voice.test(); });
$('btn-natural-test').addEventListener('click', () => { voice.unlock(); voice.test(); });
$('btn-natural-forget').addEventListener('click', () => {
  void natural?.forget();
  settings = { ...settings, naturalVoice: false }; saveSettings(settings);
  voice.useNatural(null); fillSettings();
  naturalNotice = 'Removed. Turn Natural voice on again to re-download it.'; renderNatural();
});
const segments = [...document.querySelectorAll<HTMLElement>('.seg')].map(initSegmented);
function fillSettings() {
  const ns = $<HTMLSelectElement>('natural-select');
  if (!ns.options.length) void import('./natural/natural').then(({ NATURAL_VOICES }) => { ns.innerHTML = NATURAL_VOICES.map((v) => `<option value="${v.id}">${esc(v.label)}</option>`).join(''); ns.value = settings.naturalVoiceId; });
  renderNatural();
  for (const [k, v] of Object.entries(settings)) {
    const el = form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) continue;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = !!v; else el.value = String(v);
  }
  requestAnimationFrame(() => segments.forEach((s) => s.refresh()));
}
form.addEventListener('change', () => {
  const g = (k: string) => form.elements.namedItem(k) as HTMLInputElement;
  settings = {
    localWeather: g('localWeather').checked,
    voice: g('voice').checked, voiceName: (form.elements.namedItem('voiceName') as HTMLSelectElement).value,
    naturalVoice: g('naturalVoice').checked, naturalVoiceId: (form.elements.namedItem('naturalVoiceId') as HTMLSelectElement).value || 'af_heart', warnFactor: Number(g('warnFactor').value), avoidTolls: g('avoidTolls').checked,
    avoidHighways: g('avoidHighways').checked, carpool: g('carpool').checked,
    units: g('units').value as Settings['units'], theme: g('theme').value as Settings['theme'],
  };
  const naturalOn = !!natural && natural.status !== 'off';
  saveSettings(settings);
  if (settings.naturalVoice !== naturalOn) { naturalNotice = ''; void setNatural(settings.naturalVoice); }
  natural?.setVoice(settings.naturalVoiceId);
  renderNatural();
  flyover?.setWeather(settings.localWeather);
  units = resolveUnits(settings);
  voice.enabled = settings.voice;
  voice.preferred = settings.voiceName;
  voice.pick();
  applyTheme();
});
$('btn-clear-places').addEventListener('click', () => { savePlaces({ recent: [] }); clearLastLocation(); skyLocation = null; flyover?.setLocation(null); renderQuick(); });
$('btn-settings').addEventListener('click', () => { fillVoices(); fillSettings(); show('settings'); });
$('btn-settings-back').addEventListener('click', () => { show('search'); renderQuick(); });
$('provider-info').textContent = `Routing: ${routing.attribution}. Search: ${geocoder.attribution}. Map: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors.`;

// ---- Boot -------------------------------------------------------------------------------
renderQuick();
renderFrom();
{
  // If the phone closed the app while the voice was loading (usually out of memory), don't
  // try again automatically.
  if (settings.naturalVoice && localStorage.getItem('lanewise.natural.loading')) {
    localStorage.removeItem('lanewise.natural.loading');
    settings = { ...settings, naturalVoice: false }; saveSettings(settings);
    naturalNotice = 'The natural voice was turned off: the app closed unexpectedly while loading it last time, possibly from low memory. You can try again.';
  }
  if (settings.naturalVoice) setTimeout(() => { if (settings.naturalVoice && !natural) void setNatural(true); }, 1500);
}
// 3D avenue flyover behind the main page. Three.js is large, so it loads after the page
// is up; it fades in when ready and only animates while the main page is showing.
let flyover: Flyover | null = null;
let skyLocation: [number, number] | null = null;
const flyHost = $('road-scene');
const flyActive = () => !document.hidden && !$('screen-search').hidden && !$('screen-search').classList.contains('searching');
setTimeout(() => {
  void import('./flyover').then(({ mountFlyover }) => {
    flyover = mountFlyover(flyHost, {
      at: skyLocation, live: settings.localWeather === true,
      still: matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    if (flyover) { flyHost.classList.add('ready'); flyover.setActive(flyActive()); }
  }).catch(() => {});
}, 700);
const syncFlyover = () => flyover?.setActive(flyActive());
document.addEventListener('visibilitychange', syncFlyover);
new MutationObserver(syncFlyover).observe($('screen-search'), { attributes: true, attributeFilter: ['hidden', 'class'] });
show('search');
// Opening animation: the search box, settings button and From button fly in and land.
playIntro([
  { el: $('search'), from: 'left', delay: 120 },
  { el: $('btn-settings'), from: 'right', delay: 330 },
  { el: $('from-chip'), from: 'left', delay: 540 },
]);
locate();
if ('serviceWorker' in navigator && import.meta.env.PROD && !isNativeApp) navigator.serviceWorker.register('sw.js').catch(() => {});

// Exposed for the simulator page and debugging in the console.
Object.assign(window, { lanewise: {
  /** Testing: the natural voice engine, once turned on. */
  natural: () => natural,
  /** Testing: which voice spoke the last line ('natural' | 'fallback'). */
  lastVoice: () => voice.lastSpoken,
  openDemo, startDrive,
  /** Testing: jump the main-page flyover to a point in its loop (0–1). */
  flySeek: (u: number) => flyover?.seek(u),
  /** Testing: rebuild the flyover as it would look at this time, here. */
  flyAt: async (iso: string, lon = -122.2, lat = 47.6, cover = 0) => {
    const { mountFlyover } = await import('./flyover');
    flyover?.destroy();
    flyover = mountFlyover(flyHost, { cover, at: [lon, lat], still: false, when: new Date(iso) });
  },
  /** Testing: show the sky as it would be at this time. */
  skyAt: (iso: string) => { mapView.skyTime = new Date(iso); mapView.sky = null; mapView.updateSky(); },
} });
