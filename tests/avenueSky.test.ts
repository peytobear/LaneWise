import { describe, expect, it, vi } from 'vitest';
import { cloudFraction, localSun, weatherFeed, weatherUrl } from '../src/app/avenueSky';

describe('avenue sky', () => {
  it('uses local time when position is unavailable', () => {
    expect(localSun(new Date(2026,5,1,12),null).elevation).toBeGreaterThan(20);
    expect(localSun(new Date(2026,5,1,0),null).elevation).toBeLessThan(-10);
  });
  it('rounds longitude and latitude and ignores invalid positions', () => {
    const params = new URL(weatherUrl([-73.985,40.741])!).searchParams;
    expect(params.get('latitude')).toBe('40.7');
    expect(params.get('longitude')).toBe('-74.0');
    expect(weatherUrl([20,91])).toBeNull();
  });
  it('validates cloud cover and obscures the sun during rain', () => {
    expect(cloudFraction({current:{cloud_cover:45}})).toBe(0.45);
    expect(cloudFraction({current:{cloud_cover:115}})).toBeNull();
    expect(cloudFraction({current:{cloud_cover:10,weather_code:61}})).toBeGreaterThan(0.9);
  });
  it('skips missing positions, deduplicates fixes and clears stale conditions', async () => {
    const request = vi.fn(async () => Response.json({current:{cloud_cover:84}}));
    vi.stubGlobal('fetch',request);
    const feed = weatherFeed(()=>{});
    try {
      feed.update(null);
      expect(request).not.toHaveBeenCalled();
      feed.update([-74,40.712]);
      feed.update([-74,40.711]);
      await vi.waitFor(()=>expect(feed.cover()).toBe(0.84));
      expect(request).toHaveBeenCalledTimes(1);
      feed.update(null);
      expect(feed.cover()).toBe(0);
    } finally { feed.stop(); vi.unstubAllGlobals(); }
  });
});
