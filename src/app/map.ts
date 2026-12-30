// Map view on MapLibre GL with free OpenFreeMap vector tiles (OpenStreetMap data).
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 runs tile parsing in a module worker; let Vite bundle it and tell MapLibre where it is.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import type { LonLat } from '../geo/geo';
import type { NavRoute } from '../providers/types';
import { skyColors, sunPosition, type SkyColors } from './sun';

const STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';
/** Tilt while driving: enough to see the road ahead and a strip of real sky above it. */
export const DRIVE_PITCH = 76;

function blankStyle(dark: boolean): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': dark ? '#15181d' : '#eef0f2' } }],
  };
}

export interface Spot { coord: LonLat; kind: 'trap' | 'tight' | 'no_data_light' | 'label'; text?: string }

export class MapView {
  readonly map: maplibregl.Map;
  private dark = false;
  private blank = false;
  private routes: NavRoute[] = [];
  private selected = 0;
  private markers: maplibregl.Marker[] = [];
  private me: maplibregl.Marker;
  private spots: Spot[] = [];
  following = false;

  constructor(container: HTMLElement, start?: LonLat) {
    this.dark = matchMedia('(prefers-color-scheme: dark)').matches;
    this.map = new maplibregl.Map({
      container,
      style: this.dark ? STYLE_DARK : STYLE_LIGHT,
      center: start ?? [-98.5, 39.5],
      zoom: start ? 12 : 3,
      attributionControl: { compact: true },
      pitchWithRotate: false,
      maxPitch: 80,
    });
    const el = document.createElement('div');
    el.className = 'me';
    el.innerHTML = '<svg viewBox="0 0 40 40"><path d="M20 4 L33 34 L20 27 L7 34 Z"/></svg>';
    this.me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    this.map.on('style.load', () => { this.addLayers(); this.applyDriving(); });
    this.map.on('dragstart', () => { this.following = false; container.dispatchEvent(new CustomEvent('unfollow')); });
  }

  setTheme(dark: boolean) {
    if (dark === this.dark) return;
    this.dark = dark;
    if (!this.blank) this.map.setStyle(dark ? STYLE_DARK : STYLE_LIGHT);
    else this.map.setStyle(blankStyle(dark));
  }

  /** Demo routes play on an empty canvas: their street names are made up. */
  setBlank(blank: boolean) {
    if (blank === this.blank) return;
    this.blank = blank;
    this.map.setStyle(blank ? blankStyle(this.dark) : this.dark ? STYLE_DARK : STYLE_LIGHT);
  }

  private addLayers() {
    const m = this.map;
    if (m.getSource('routes')) return;
    m.addSource('routes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addLayer({ id: 'route-alt', type: 'line', source: 'routes', filter: ['!=', ['get', 'sel'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#8a93a0', 'line-width': 6, 'line-opacity': 0.7 } });
    m.addLayer({ id: 'route-casing', type: 'line', source: 'routes', filter: ['==', ['get', 'sel'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b3d91', 'line-width': 11 } });
    m.addLayer({ id: 'route-main', type: 'line', source: 'routes', filter: ['==', ['get', 'sel'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2f7cf6', 'line-width': 7 } });
    m.on('click', 'route-alt', (e: maplibregl.MapLayerMouseEvent) => {
      const i = e.features?.[0]?.properties?.i;
      if (typeof i === 'number') this.map.getContainer().dispatchEvent(new CustomEvent('pickroute', { detail: i }));
    });
    this.draw();
  }

  showRoutes(routes: NavRoute[], selected: number, spots: Spot[]) {
    this.routes = routes;
    this.selected = selected;
    this.spots = spots;
    this.draw();
  }

  private draw() {
    const src = this.map.getSource('routes') as GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: 'FeatureCollection',
        features: this.routes.map((r, i) => ({ type: 'Feature', properties: { sel: i === this.selected, i }, geometry: { type: 'LineString', coordinates: r.coords } }))
          .sort((a) => (a.properties.sel ? 1 : -1)),
      });
    }
    for (const mk of this.markers) mk.remove();
    this.markers = this.spots.map((s) => {
      const el = document.createElement('div');
      el.className = `spot spot-${s.kind}`;
      if (s.text) el.textContent = s.text;
      el.title = s.kind === 'trap' ? 'Turn-only lane before your turn' : s.kind === 'tight' ? 'Tight lane change' : s.kind === 'no_data_light' ? 'Light without lane info' : '';
      return new maplibregl.Marker({ element: el }).setLngLat(s.coord).addTo(this.map);
    });
  }

  fit(coords: LonLat[], padding = 60) {
    if (!coords.length) return;
    const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
    for (const c of coords) b.extend(c);
    this.map.fitBounds(b, { padding, duration: 600, maxZoom: 16 });
  }

  showMe(coord: LonLat, heading: number) {
    this.me.setLngLat(coord).setRotation(heading).addTo(this.map);
  }

  /** While driving, 3D buildings are hidden: at a low, tilted view they hide the road ahead. */
  /** The real sky for where the map is and the time now (or a set time, for testing). */
  sky: SkyColors | null = null;
  skyTime: Date | null = null;
  updateSky(at?: LonLat) {
    const [lon, lat] = at ?? this.map.getCenter().toArray();
    const { elevation, azimuth, morning } = sunPosition(this.skyTime ?? new Date(), lat, lon);
    this.sunAzimuth = azimuth;
    this.sky = skyColors(elevation, morning);
    this.applySky();
  }
  private sunAzimuth = 180;
  /** The sky is a CSS gradient behind the (transparent above the horizon) map canvas. */
  private applySky() {
    if (!this.sky) return;
    const s = this.sky, st = this.map.getContainer().style;
    st.setProperty('--sky-top', s.top); st.setProperty('--sky', s.sky);
    st.setProperty('--sky-horizon', s.horizon); st.setProperty('--sky-glow', String(s.glow));
    this.map.getContainer().classList.add('has-sky');
    document.documentElement.dataset.sky = s.phase;
  }
  /** Where the horizon and the sun are on screen for the current camera. */
  private placeSky(pitch: number, bearing: number, top: number, bottom: number) {
    const el = this.map.getContainer(), h = el.clientHeight;
    const fov = (this.map as unknown as { transform?: { fov?: number } }).transform?.fov ?? 36.87;
    const f = h / 2 / Math.tan((fov / 2) * Math.PI / 180); // focal length in px
    const cy = top + (h - top - bottom) / 2; // MapLibre aims the camera at the padded centre
    const horizon = cy - f * Math.tan(((90 - pitch) * Math.PI) / 180);
    el.style.setProperty('--horizon', `${Math.round(horizon)}px`);
    // Sun left/right of straight ahead, clamped to just off the screen edges.
    let rel = ((this.sunAzimuth - bearing + 540) % 360) - 180;
    const behind = Math.abs(rel) > 90;
    rel = Math.max(-60, Math.min(60, rel));
    el.style.setProperty('--sun-x', `${50 + (rel / 40) * 50}%`);
    el.style.setProperty('--sun-glow', behind ? '0.35' : '1');
  }

  private driving = false;
  setDriving(on: boolean) { this.driving = on; this.applyDriving(); }
  private applyDriving() {
    const style = this.map.getStyle();
    for (const l of style?.layers ?? []) {
      if (l.type === 'fill-extrusion') this.map.setLayoutProperty(l.id, 'visibility', this.driving ? 'none' : 'visible');
    }
  }

  /** Space covered by the driving screen's top and bottom panels, in pixels. */
  private insets = { top: 0, bottom: 0 };
  setInsets(top: number, bottom: number) { this.insets = { top, bottom }; }

  /**
   * Driving view: close in and tilted, with the car low on the screen (just above the bottom
   * panel) so most of the map shows the road ahead. Zooms out a little at highway speed so
   * the next turn still comes into view in time.
   */
  follow(coord: LonLat, heading: number, ms: number, speed = 0) {
    this.showMe(coord, heading);
    if (!this.following) return;
    const h = this.map.getContainer().clientHeight;
    const bottom = this.insets.bottom;
    const carY = h - bottom - Math.max(90, h * 0.14); // where the car sits on screen
    const top = Math.max(this.insets.top, 2 * carY - h + bottom);
    const zoom = 18.6 - Math.min(1.3, Math.max(0, speed - 12) * 0.075); // 18.6 in town, ~17.3 on highways
    this.placeSky(DRIVE_PITCH, heading, top, bottom);
    this.map.easeTo({ center: coord, bearing: heading, pitch: DRIVE_PITCH, zoom, duration: Math.min(ms, 1000), easing: (t: number) => t, padding: { top, bottom, left: 0, right: 0 } });
  }

  resetView() {
    this.map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 0 });
  }

  resize() { this.map.resize(); }
}
