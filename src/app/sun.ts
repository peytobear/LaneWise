// Where the sun is right now, and what colour the sky should be because of it.
// Standard low-precision solar position (accurate to well under a degree), no network needed.

const rad = Math.PI / 180;

/** Sun elevation above the horizon in degrees (negative = below), and whether it's morning. */
export function sunPosition(date: Date, lat: number, lon: number): { elevation: number; azimuth: number; morning: boolean } {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545; // days since J2000
  const g = (357.529 + 0.98560028 * d) * rad; // mean anomaly
  const q = 280.459 + 0.98564736 * d; // mean longitude
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad; // ecliptic longitude
  const e = (23.439 - 0.00000036 * d) * rad; // obliquity
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15; // degrees
  let ha = ((gmst + lon) * rad - ra) % (2 * Math.PI);
  if (ha > Math.PI) ha -= 2 * Math.PI; else if (ha < -Math.PI) ha += 2 * Math.PI;
  const sinEl = Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha);
  // Compass direction of the sun, degrees clockwise from north.
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat * rad) - Math.tan(dec) * Math.cos(lat * rad)) / rad + 180;
  return { elevation: Math.asin(sinEl) / rad, azimuth: (az + 360) % 360, morning: ha < 0 };
}

/** Next time (within 24 h) the sun crosses the horizon going down; null in polar day/night. */
export function nextSunset(from: Date, lat: number, lon: number): Date | null {
  const SET = -0.833; // standard sunset: upper limb touches the horizon, with refraction
  let prev = sunPosition(from, lat, lon).elevation;
  for (let m = 2; m <= 24 * 60; m += 2) {
    const t = new Date(from.getTime() + m * 60000);
    const el = sunPosition(t, lat, lon).elevation;
    if (prev >= SET && el < SET) {
      // refine to the minute
      for (let s = m - 2; s <= m; s += 1 / 6) {
        const tt = new Date(from.getTime() + s * 60000);
        if (sunPosition(tt, lat, lon).elevation < SET) return tt;
      }
      return t;
    }
    prev = el;
  }
  return null;
}

export interface SkyColors { top: string; sky: string; horizon: string; fog: string; /** 0–1: how strongly the sun glows on the horizon */ glow: number; phase: 'night' | 'twilight' | 'sunset' | 'sunrise' | 'golden' | 'day' }

type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const toHex = (c: RGB) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (a: string, b: string, t: number) => { const x = hex(a), y = hex(b); return toHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as RGB); };

// Keyframes by sun elevation. Sunrise and sunset share the blues but differ near the horizon:
// evenings glow orange-red, mornings a softer pink-gold.
const KEYS: { el: number; sky: string; eve: string; morn: string; fog: string }[] = [
  { el: -18, sky: '#070b1c', eve: '#121a36', morn: '#121a36', fog: '#0b1124' }, // night
  { el: -9, sky: '#101a40', eve: '#2c2f63', morn: '#2d3a6b', fog: '#161f40' }, // late dusk
  { el: -4, sky: '#24356f', eve: '#8a4f7a', morn: '#9a6b8e', fog: '#3a3560' }, // blue hour
  { el: 0, sky: '#3e5ba4', eve: '#ff7a45', morn: '#ff9e7a', fog: '#d99079' }, // sun on the horizon
  { el: 5, sky: '#5d8fd6', eve: '#ffb36b', morn: '#ffd0a0', fog: '#efc9a8' }, // golden hour
  { el: 14, sky: '#6eaaf0', eve: '#cfe4fb', morn: '#d6e9fc', fog: '#e3eef9' }, // day
];

export function skyColors(elevation: number, morning: boolean): SkyColors {
  const el = Math.max(KEYS[0]!.el, Math.min(KEYS[KEYS.length - 1]!.el, elevation));
  let i = 0;
  while (i < KEYS.length - 2 && el > KEYS[i + 1]!.el) i++;
  const a = KEYS[i]!, b = KEYS[i + 1]!;
  const t = (el - a.el) / (b.el - a.el);
  const phase: SkyColors['phase'] = elevation < -9 ? 'night' : elevation < -2 ? 'twilight'
    : elevation < 3 ? (morning ? 'sunrise' : 'sunset') : elevation < 10 ? 'golden' : 'day';
  const sky = mix(a.sky, b.sky, t);
  return {
    top: mix(sky, '#000000', 0.18),
    sky,
    glow: Math.max(0, 1 - Math.abs(elevation - 1) / 8),
    horizon: mix(morning ? a.morn : a.eve, morning ? b.morn : b.eve, t),
    fog: mix(a.fog, b.fog, t),
    phase,
  };
}
