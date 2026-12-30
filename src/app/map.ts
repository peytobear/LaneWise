// Map view on MapLibre GL with free OpenFreeMap vector tiles (OpenStreetMap data).
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 runs tile parsing in a module worker; let Vite bundle it and tell MapLibre where it is.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import type { LonLat } from '../geo/geo';
import type { NavRoute } from '../providers/types';

const STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';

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
    });
    const el = document.createElement('div');
    el.className = 'me';
    el.innerHTML = '<svg viewBox="0 0 40 40"><path d="M20 4 L33 34 L20 27 L7 34 Z"/></svg>';
    this.me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    this.map.on('style.load', () => this.addLayers());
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

  follow(coord: LonLat, heading: number, ms: number) {
    this.showMe(coord, heading);
    if (!this.following) return;
    this.map.easeTo({ center: coord, bearing: heading, pitch: 50, zoom: 17, duration: Math.min(ms, 1000), easing: (t: number) => t, padding: { top: 260, bottom: 60, left: 0, right: 0 } });
  }

  resetView() {
    this.map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 0 });
  }

  resize() { this.map.resize(); }
}
