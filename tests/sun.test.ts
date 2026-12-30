import { describe, expect, it } from 'vitest';
import { nextSunset, skyColors, sunPosition } from '../src/app/sun';

const SEATTLE = { lat: 47.6062, lon: -122.3321 };

describe('sun', () => {
  it('finds Seattle sunset on 29 Dec 2026 around 4:24 pm PST (00:24 UTC)', () => {
    const s = nextSunset(new Date('2026-12-29T18:00:00Z'), SEATTLE.lat, SEATTLE.lon)!;
    const minutes = s.getUTCHours() * 60 + s.getUTCMinutes() + (s.getUTCDate() === 30 ? 24 * 60 : 0);
    expect(Math.abs(minutes - (24 * 60 + 24))).toBeLessThanOrEqual(4);
  });
  it('has a low winter noon sun in Seattle (~19°) and night at midnight', () => {
    const noon = sunPosition(new Date('2026-12-29T20:14:00Z'), SEATTLE.lat, SEATTLE.lon);
    expect(noon.elevation).toBeGreaterThan(17.5); expect(noon.elevation).toBeLessThan(20.5);
    expect(sunPosition(new Date('2026-12-30T08:00:00Z'), SEATTLE.lat, SEATTLE.lon).elevation).toBeLessThan(-40);
  });
  it('puts the winter sunset in the south-west and sunrise in the south-east', () => {
    const set = sunPosition(new Date('2026-12-30T00:20:00Z'), SEATTLE.lat, SEATTLE.lon).azimuth;
    const rise = sunPosition(new Date('2026-12-29T16:00:00Z'), SEATTLE.lat, SEATTLE.lon).azimuth;
    expect(set).toBeGreaterThan(228); expect(set).toBeLessThan(238);
    expect(rise).toBeGreaterThan(122); expect(rise).toBeLessThan(132);
  });
  it('tells morning from evening', () => {
    expect(sunPosition(new Date('2026-12-29T17:00:00Z'), SEATTLE.lat, SEATTLE.lon).morning).toBe(true); // 9 am
    expect(sunPosition(new Date('2026-12-29T23:30:00Z'), SEATTLE.lat, SEATTLE.lon).morning).toBe(false); // 3:30 pm
  });
  it('colours the sky by phase', () => {
    expect(skyColors(40, false).phase).toBe('day');
    expect(skyColors(0, false).phase).toBe('sunset');
    expect(skyColors(0, true).phase).toBe('sunrise');
    expect(skyColors(-30, false).phase).toBe('night');
    expect(skyColors(0, false).horizon).toBe('#ff7a45');
    expect(skyColors(-30, false).sky).toBe('#070b1c');
  });
});
