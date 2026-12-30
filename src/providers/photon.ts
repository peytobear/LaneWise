// Place search on OpenStreetMap data via Photon (komoot's public instance by default).
// Photon is built for search-as-you-type; we still debounce and wait for 3 characters to be
// a fair user of a free service.
import type { LonLat } from '../geo/geo';
import type { GeocodingProvider, Place } from './types';

interface PhotonFeature {
  geometry: { coordinates: LonLat };
  properties: {
    osm_id?: number; osm_type?: string; name?: string; housenumber?: string; street?: string;
    city?: string; district?: string; state?: string; country?: string; postcode?: string; type?: string;
  };
}

export function photonToPlace(f: PhotonFeature): Place {
  const p = f.properties;
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name ?? (street || p.city || 'Unnamed place');
  const detail = [p.name ? street : '', p.city ?? p.district, p.state].filter((x) => x && x !== name).join(', ');
  return { id: `${p.osm_type ?? ''}${p.osm_id ?? f.geometry.coordinates.join(',')}`, name, detail, coord: f.geometry.coordinates };
}

export class PhotonProvider implements GeocodingProvider {
  readonly name = 'Photon (OpenStreetMap)';
  readonly attribution = 'Search © Photon by komoot · Data © OpenStreetMap contributors';
  constructor(private base = 'https://photon.komoot.io') {}

  /**
   * With `near` and `localKm`, only places within about that distance are returned (a box
   * around you), which is what you want almost every time; pass no localKm to search everywhere.
   */
  async search(query: string, near?: LonLat, signal?: AbortSignal, localKm?: number): Promise<Place[]> {
    const u = new URL(`${this.base}/api/`);
    u.searchParams.set('q', query);
    u.searchParams.set('limit', '7');
    u.searchParams.set('lang', 'en');
    if (near) {
      u.searchParams.set('lon', near[0].toFixed(3));
      u.searchParams.set('lat', near[1].toFixed(3));
      if (localKm) {
        const dLat = localKm / 111, dLon = localKm / (111 * Math.cos((near[1] * Math.PI) / 180));
        u.searchParams.set('bbox', [near[0] - dLon, near[1] - dLat, near[0] + dLon, near[1] + dLat].map((x) => x.toFixed(3)).join(','));
      } else {
        u.searchParams.set('zoom', '8'); // wide area: still prefer nearer places
      }
    }
    const r = await fetch(u, { signal });
    if (!r.ok) throw new Error(`Search failed (${r.status})`);
    const j = (await r.json()) as { features: PhotonFeature[] };
    return j.features.map(photonToPlace);
  }

  async reverse(p: LonLat, signal?: AbortSignal): Promise<Place | null> {
    const u = new URL(`${this.base}/reverse`);
    u.searchParams.set('lon', p[0].toFixed(5));
    u.searchParams.set('lat', p[1].toFixed(5));
    const r = await fetch(u, { signal });
    if (!r.ok) return null;
    const j = (await r.json()) as { features: PhotonFeature[] };
    return j.features[0] ? photonToPlace(j.features[0]) : null;
  }
}
