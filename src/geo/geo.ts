// Geometry helpers. Pure functions, [lon, lat] order like GeoJSON.
export type LonLat = [number, number];

const R = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function haversine(a: LonLat, b: LonLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a: LonLat, b: LonLat): number {
  const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
  const x = Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) - Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function destination(p: LonLat, bearingDeg: number, dist: number): LonLat {
  const d = dist / R, b = toRad(bearingDeg), lat1 = toRad(p[1]), lon1 = toRad(p[0]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 = lon1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [toDeg(lon2), toDeg(lat2)];
}

/** Decode a Google-style encoded polyline (precision 6 for Valhalla/OSRM polyline6). */
export function decodePolyline(str: string, precision = 6): LonLat[] {
  const factor = 10 ** precision;
  const out: LonLat[] = [];
  let lat = 0, lon = 0, i = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let result = 0, shift = 0, b: number;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d; else lon += d;
    }
    out.push([lon / factor, lat / factor]);
  }
  return out;
}

export function encodePolyline(coords: LonLat[], precision = 6): string {
  const factor = 10 ** precision;
  let out = '', pLat = 0, pLon = 0;
  const enc = (v: number) => {
    let s = v < 0 ? ~(v << 1) : v << 1;
    while (s >= 0x20) { out += String.fromCharCode((0x20 | (s & 0x1f)) + 63); s >>= 5; }
    out += String.fromCharCode(s + 63);
  };
  for (const [lon, lat] of coords) {
    const iLat = Math.round(lat * factor), iLon = Math.round(lon * factor);
    enc(iLat - pLat); enc(iLon - pLon); pLat = iLat; pLon = iLon;
  }
  return out;
}

/** A polyline with cumulative distances, for "where am I along the route" questions. */
export class Line {
  readonly cum: number[];
  readonly length: number;
  constructor(readonly coords: LonLat[]) {
    this.cum = [0];
    for (let i = 1; i < coords.length; i++) this.cum.push(this.cum[i - 1]! + haversine(coords[i - 1]!, coords[i]!));
    this.length = this.cum[this.cum.length - 1] ?? 0;
  }

  /** Point and heading at distance d along the line. */
  at(d: number): { p: LonLat; heading: number } {
    const c = this.coords;
    if (c.length < 2) return { p: c[0] ?? [0, 0], heading: 0 };
    d = Math.max(0, Math.min(this.length, d));
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.cum[mid]! <= d) lo = mid; else hi = mid; }
    const a = c[lo]!, b = c[hi]!;
    const seg = this.cum[hi]! - this.cum[lo]!;
    const t = seg > 0 ? (d - this.cum[lo]!) / seg : 0;
    return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading: bearing(a, b) };
  }

  /**
   * Snap a GPS point to the line. Searches near the last known progress first so a route
   * that doubles back doesn't make us jump. Returns distance along and off-line distance.
   */
  project(p: LonLat, near?: number, window = 600): { along: number; offset: number; segHeading: number } {
    const c = this.coords;
    let best = { along: 0, offset: Infinity, segHeading: 0 };
    const kx = Math.cos(toRad(p[1])) * 111320, ky = 110540; // local metres per degree
    for (let i = 0; i < c.length - 1; i++) {
      if (near !== undefined && (this.cum[i + 1]! < near - 100 || this.cum[i]! > near + window)) continue;
      const a = c[i]!, b = c[i + 1]!;
      const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky;
      const bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const off = Math.hypot(ax + dx * t, ay + dy * t);
      if (off < best.offset) best = { along: this.cum[i]! + t * (this.cum[i + 1]! - this.cum[i]!), offset: off, segHeading: bearing(a, b) };
    }
    if (near !== undefined && best.offset > 80) return this.project(p); // lost: search everywhere
    return best;
  }

  /** Index of the coordinate at or before distance d. */
  indexAt(d: number): number {
    let i = 0;
    while (i + 1 < this.cum.length && this.cum[i + 1]! <= d) i++;
    return i;
  }
}

export function headingDiff(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}
