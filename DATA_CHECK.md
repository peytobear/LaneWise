# Step 1: lane data check on real routes (2026-12-29)

Scripts: `tools/coverage.mjs`, `tools/coverage-signals.mjs`, routes in `tools/routes.mjs`. Run them with `node tools/<script>.mjs`.

## Providers checked
| Provider | Cost / limits | Lane data | Live traffic |
|---|---|---|---|
| Valhalla, FOSSGIS public server | Free, best-effort service. I couldn't read the written terms because the FOSSGIS site blocks automated fetches. | Per intersection (OSRM format), with `active`/`valid` flags | No |
| OSRM demo server | Free. "Reasonable, non-commercial" use only, max 1 request per second, no uptime guarantee | Per intersection, only where `turn:lanes` is tagged | No |
| Mapbox Directions | 100,000 requests/month free, then $2 per 1,000. Needs an account and token. | Per intersection, from Mapbox's own data | Yes (`driving-traffic`) |

Valhalla and OSRM both read the same OpenStreetMap tags, so their coverage is the same in principle. I couldn't test Mapbox without a key.

## Corrected results: one count per intersection (tools/coverage-compare.mjs)
The first table below double-counted big intersections, which have several signal points in OSM. With each intersection counted once:

| Route | Lights passed | With lane data (Valhalla / OSM) |
|---|---|---|
| Seattle: Downtown → Fremont | 21 | 16 (76%) |
| Seattle: Bellevue → Redmond | 15 | 13 (87%) |
| Austin: Downtown → The Domain | 14 | 7 (50%) |
| Chicago: Loop → Wicker Park | 20 | 13 (65%) |
| Los Angeles: Santa Monica → Culver City | 18 | 10 (56%) |
| Houston: Galleria → Downtown | 8 | 1 (13%) |
| Phoenix: Tempe → Scottsdale | 24 | 20 (83%) |
| Atlanta area: Marietta → Smyrna | 18 | 12 (67%) |
| Columbus OH: Downtown → Easton | 14 | 8 (57%) |
| Boston: Back Bay → Cambridge | 17 | 16 (94%) |
| Berlin: Mitte → Charlottenburg | 53 | 22 (42%) |
| **All** | **222** | **138 (62%)** |

## OSM vs Mapbox, same method, same routes (tools/coverage-compare.mjs)
| Route | Valhalla (OSM) | Mapbox driving-traffic |
|---|---|---|
| Seattle: Downtown → Fremont | 16/21 (76%) | 15/20 (75%) |
| Seattle: Bellevue → Redmond | 13/15 (87%) | 15/16 (94%) |
| Austin: Downtown → The Domain | 7/14 (50%) | 5/14 (36%) |
| Chicago: Loop → Wicker Park | 13/20 (65%) | 16/18 (89%) |
| Los Angeles: Santa Monica → Culver City | 10/18 (56%) | 16/20 (80%) |
| Houston: Galleria → Downtown | 1/8 (13%) | 12/25 (48%) (different route) |
| Phoenix: Tempe → Scottsdale | 20/24 (83%) | 18/23 (78%) |
| Atlanta area: Marietta → Smyrna | 12/18 (67%) | 11/15 (73%) |
| Columbus OH: Downtown → Easton | 8/14 (57%) | 10/14 (71%) |
| Boston: Back Bay → Cambridge | 16/17 (94%) | 14/16 (88%) |
| Berlin: Mitte → Charlottenburg | 22/53 (42%) | 21/52 (40%) |
| **All** | **138/222 (62%)** | **153/233 (66%)** |

The two providers often pick different routes, so they pass different lights. Mapbox is slightly ahead overall, and it has live traffic.

### Mapbox licence problem (read from https://www.mapbox.com/legal/tos on 2026-12-29)
> "If your Licensed Application is related to vehicle usage, you must purchase a separate development license for non-production use and a separate commercial license for production use under an active order before accessing or using Services in your application."

"Vehicle usage" includes "applications primarily intended for use within vehicles". A turn-by-turn driving app is that kind of app, so the free tier does not cover LaneWise, not even for testing. Mapbox calls were stopped after the 11 coverage requests above.

## First pass (superseded: counts big intersections more than once)
Lane data at the **traffic lights** each route passes through. These are the intersections where the right-turn-only trap happens.

| Route | Lights on route | With lane data |
|---|---|---|
| Seattle: Downtown → Fremont | 70 | 34 (49%) |
| Seattle: Bellevue → Redmond | 48 | 34 (71%) |
| Austin: Downtown → The Domain | 43 | 12 (28%) |
| Chicago: Loop → Wicker Park | 61 | 23 (38%) |
| Los Angeles: Santa Monica → Culver City | 46 | 15 (33%) |
| Phoenix: Tempe → Scottsdale | 81 | 43 (53%) |
| Atlanta area: Marietta → Smyrna | 45 | 20 (44%) |
| Columbus OH: Downtown → Easton | 39 | 12 (31%) |
| Boston: Back Bay → Cambridge | 47 | 37 (79%) |
| Berlin: Mitte → Charlottenburg | 169 | 45 (27%) |
| **All** | **649** | **275 (42%)** |

Houston failed with a network error and is not included.

Other measures from the same routes:
- Lane **count** (`lanes` tag) covers 90–100% of route length on every route.
- Turn-lane markings (`turn:lanes`) cover 14–56% of route length. This tag usually sits only on the short approach to an intersection, so length percentages understate it.

### Caveats
- A large intersection appears as several routed points near one light, so the light counts are approximate.
- Present data isn't necessarily correct or current. OSM is edited by volunteers.

## What this means
The app knows the number of lanes almost everywhere. It knows which lanes are turn-only at about **6 lights in 10**, and the share ranges from 13% to 94% by city. At the other lights it can only say "lane info not available here". So it would catch the trap only some of the time, and you can't tell in advance where it will.

## Decision (2026-12-29)
Built on the free OpenStreetMap data via the FOSSGIS Valhalla server, as you chose. Mapbox is ruled out by its vehicle-use licence terms. The app labels ETAs "without traffic" and says "lane info not available here" wherever the data has no markings.
