import type { Lane, LaneAccess, Turn } from './types';

const TURN_MAP: Record<string, Turn> = {
  through: 'straight', straight: 'straight', left: 'left', right: 'right',
  slight_left: 'slight_left', slight_right: 'slight_right', sharp_left: 'sharp_left', sharp_right: 'sharp_right',
  reverse: 'uturn', uturn: 'uturn', none: 'none', '': 'none',
  merge_to_left: 'merge_to_left', merge_to_right: 'merge_to_right',
  // OSRM / Valhalla / Mapbox spellings
  'slight left': 'slight_left', 'slight right': 'slight_right', 'sharp left': 'sharp_left', 'sharp right': 'sharp_right',
};

export function parseTurn(s: string): Turn {
  const k = s.trim().toLowerCase();
  // Own keys only: a value like "__proto__" or "constructor" must not reach Object's built-ins.
  return Object.hasOwn(TURN_MAP, k) ? TURN_MAP[k]! : 'none';
}

/** Parse an OSM `turn:lanes` value, e.g. "left|through|through;right". */
export function parseTurnLanes(value: string, access?: (LaneAccess | undefined)[]): Lane[] {
  return value.split('|').map((v, i) => ({
    turns: v.split(';').map(parseTurn),
    ...(access?.[i] ? { access: access[i] } : {}),
  }));
}

/** Parse `hov:lanes` / `bus:lanes` / `bicycle:lanes` style values into per-lane access. */
export function parseAccessLanes(tags: Record<string, string>, suffix = ''): (LaneAccess | undefined)[] | undefined {
  const get = (k: string) => tags[`${k}:lanes${suffix}`];
  const sources: [string | undefined, LaneAccess][] = [
    [get('hov'), 'hov'], [get('bus'), 'bus'], [get('psv'), 'bus'], [get('bicycle'), 'bike'],
  ];
  let out: (LaneAccess | undefined)[] | undefined;
  for (const [val, kind] of sources) {
    if (!val) continue;
    const parts = val.split('|');
    out ??= parts.map(() => undefined);
    parts.forEach((p, i) => {
      if (p === 'designated' || (kind !== 'bike' && p === 'only')) out![i] = kind;
    });
  }
  const acc = get('access') ?? get('motor_vehicle');
  if (acc) {
    const parts = acc.split('|');
    out ??= parts.map(() => undefined);
    parts.forEach((p, i) => { if (p === 'no' && !out![i]) out![i] = 'restricted'; });
  }
  return out;
}
