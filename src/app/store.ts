// Settings and saved places, kept only in this browser (localStorage). See README for service data use.
import type { Place } from '../providers/types';
import type { Units } from '../lane/phrasing';

export interface Settings {
  localWeather: boolean;
  voice: boolean;
  /** Speech voice by name; '' picks the most natural one installed. */
  voiceName: string;
  /** Downloaded AI voice (Kokoro) instead of the built-in one. */
  naturalVoice: boolean;
  naturalVoiceId: string;
  /** 1 normal, 1.5 earlier, 2 earliest. */
  warnFactor: number;
  avoidTolls: boolean;
  avoidHighways: boolean;
  carpool: boolean;
  units: 'auto' | Units;
  theme: 'auto' | 'light' | 'dark';
}

const DEFAULTS: Settings = { localWeather: false, voice: true, voiceName: '', naturalVoice: false, naturalVoiceId: 'af_heart', warnFactor: 1, avoidTolls: false, avoidHighways: false, carpool: false, units: 'auto', theme: 'auto' };
const KEY = 'lanewise.settings.v1';

export function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s: Settings) { localStorage.setItem(KEY, JSON.stringify(s)); }

export function resolveUnits(s: Settings): Units {
  if (s.units !== 'auto') return s.units;
  const lang = navigator.language || 'en-US';
  return /^en-(US|GB|LR|MM)$/i.test(lang) || lang === 'en' ? 'imperial' : 'metric';
}

export interface SavedPlaces { home?: Place; work?: Place; recent: Place[] }
const PKEY = 'lanewise.places.v1';
export function loadPlaces(): SavedPlaces {
  try { return { recent: [], ...JSON.parse(localStorage.getItem(PKEY) ?? '{}') }; } catch { return { recent: [] }; }
}
export function savePlaces(p: SavedPlaces) { localStorage.setItem(PKEY, JSON.stringify(p)); }
export function clearLastLocation() { localStorage.removeItem('lanewise.lastLocation.v1'); }
export function addRecent(p: Place) {
  const s = loadPlaces();
  s.recent = [p, ...s.recent.filter((r) => r.id !== p.id)].slice(0, 8);
  savePlaces(s);
}

// Last known position, kept on this device only, so the map opens where you are instead
// of loading a whole-country view first.
const LKEY = 'lanewise.lastLocation.v1';
export function saveLastLocation(c: [number, number]) {
  localStorage.setItem(LKEY, JSON.stringify([+c[0].toFixed(3), +c[1].toFixed(3)])); // ~100 m is plenty
}
export function loadLastLocation(): [number, number] | null {
  try { const v = JSON.parse(localStorage.getItem(LKEY) ?? 'null'); return Array.isArray(v) && v.length === 2 ? (v as [number, number]) : null; } catch { return null; }
}
