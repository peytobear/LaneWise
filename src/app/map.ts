// Map view on MapLibre GL with free OpenFreeMap vector tiles (OpenStreetMap data).
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 runs tile parsing in a module worker; let Vite bundle it and tell MapLibre where it is.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import type { LonLat } from '../geo/geo';
import { installControls, drawControls } from './trafficControls';
import type { NavRoute } from '../providers/types';
import { skyColors, sunPosition, type SkyColors } from './sun';

const STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';
/** Flat, heading-up navigation. The home-screen flyover has its own camera. */
export const DRIVE_PITCH = 0;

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
    this.me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'viewport' });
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
    installControls(m);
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
    drawControls(this.map, this.routes[this.selected]);
    for (const mk of this.markers) mk.remove();
    this.markers = this.spots.filter(s => s.kind !== 'no_data_light').map((s) => {
      const el = document.createElement('div');
      el.className = `spot spot-${s.kind}`;
      if (s.text) el.textContent = s.text;
      el.title = s.kind === 'trap' ? 'Turn-only lane before your turn' : s.kind === 'tight' ? 'Tight lane change' : '';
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

  /** The real sky for where the map is and the time now (or a set time, for testing). */
  sky: SkyColors | null = null;
  skyTime: Date | null = null;
  updateSky(at?: LonLat) {
    const [lon, lat] = at ?? this.map.getCenter().toArray();
    const { elevation, morning } = sunPosition(this.skyTime ?? new Date(), lat, lon);
    this.sky = skyColors(elevation, morning);
    document.documentElement.dataset.sky = this.sky.phase;
  }

  private driving = false;
  setDriving(on: boolean) {
    this.driving = on;
    this.map.setMaxPitch(on ? DRIVE_PITCH : 80);
    this.applyDriving();
  }
  private applyDriving() {
    const style = this.map.getStyle();
    for (const l of style?.layers ?? []) {
      if (l.type === 'fill-extrusion') this.map.setLayoutProperty(l.id, 'visibility', this.driving ? 'none' : 'visible');
    }
  }

  /** Space covered by the driving screen's top and bottom panels, in pixels. */
  private insets = { top: 0, bottom: 0 };
  setInsets(top: number, bottom: number) { this.insets = { top, bottom }; }

  /** Keep the arrow below centre to leave room for upcoming intersections. */
  follow(coord: LonLat, heading: number, ms: number, speed = 0) {
    this.showMe(coord, heading);
    if (!this.following) return;
    const h = this.map.getContainer().clientHeight;
    const bottom = this.insets.bottom;
    const carY = h - bottom - Math.max(90, h * 0.14); // where the car sits on screen
    const top = Math.max(this.insets.top, 2 * carY - h + bottom);
    // With no perspective, zoom out to show several blocks ahead at road speed.
    const zoom = 16.65 - Math.min(1.3, Math.max(0, speed - 12) * 0.075);
    this.map.easeTo({ center: coord, bearing: heading, pitch: DRIVE_PITCH, zoom, duration: Math.min(ms, 1000), easing: (t: number) => t, padding: { top, bottom, left: 0, right: 0 } });
  }

  resetView() {
    this.map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 0 });
  }

  resize() { this.map.resize(); }
}
