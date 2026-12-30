# LaneWise

Turn-by-turn navigation that tells you **which lane to be in**, early. It checks every intersection between you and your turn, not just the turn itself.

> "Stay in the middle lane. Don't move to the right lane yet. It's right-turn-only at Oak Street."
> … "Move to the right lane. Your turn is in half a mile."

It's a mobile-first web app (PWA) in TypeScript. It runs on free OpenStreetMap services and needs no API keys or accounts.

**Real signs and road markings always win.** Lane data is volunteer-mapped and incomplete. LaneWise says when it doesn't know.

---

## Quick start (desktop)

Requires Node.js 20 or newer.

```
cd C:\Users\peyto\Projects\LaneWise
npm install
npm run dev          # http://127.0.0.1:5173
npm test             # lane planner, guidance, parser and navigation tests
```

On the search screen, scroll to **Desk demos** and pick **"Your problem: right lane becomes right-turn-only…"**. Press **Simulate drive**. You'll see and hear the guidance without GPS. Use **1× / 2× / 4× / 8×** to speed it up.

You can also simulate a real route. Allow location (or tap **From** to pick a start point), search for a destination, and press **Simulate drive** instead of **Start**. On real routes, **Miss turn** makes the simulator drive straight past the next turn so you can watch it reroute.

## Use it on your iPhone (easiest)

Open **https://peytobear.github.io/LaneWise/** in Safari, tap Share → **Add to Home Screen**, then launch it from the icon. It updates itself every time code is pushed to `main` (`.github/workflows/pages.yml`). Keep the screen on and LaneWise open while driving; the installed app below removes that limit.

## Open it on your phone (from this PC)

Phone browsers only give GPS to HTTPS pages, so there's an HTTPS mode:

```
npm run phone
```

It prints a URL like `https://192.168.x.x:5173/` and a QR code. The phone must be on the same network as this PC.

1. Scan the QR code (or type the URL).
2. The certificate is self-signed, so the browser warns you.
   - **Android Chrome:** Advanced → Proceed.
   - **iPhone Safari:** Show Details → visit this website.
3. Allow location when asked.
4. If the phone can't connect, Windows Firewall is probably blocking Node. Allow "Node.js JavaScript Runtime" on **Private** networks when Windows asks, or in Windows Security → Firewall → Allow an app.

**Installing it as an app (Add to Home Screen)** needs a trusted certificate. Chrome won't register the offline service worker on a self-signed one. To get a trusted HTTPS link, run a free Cloudflare quick tunnel. It needs no account, but it downloads a program you'd install yourself:

```
npm run build
npx vite preview --port 4173            # in one terminal
cloudflared tunnel --url http://localhost:4173   # in another
```

`cloudflared` comes from Cloudflare (`winget install Cloudflare.cloudflared`). It prints an `https://….trycloudflare.com` link that works anywhere. While it runs, anyone with that link can open the app, so stop it when you're done.

## iPhone app

LaneWise is also a real iPhone app: its own icon, full screen, no browser bar. Everything else is the same code as the web app, plus:

- **GPS keeps running with the screen locked** or while you're in another app. iOS shows the blue location pill, and tracking stops when you end the drive.
- **iOS's own speech engine**, which picks up downloaded *Premium* voices. Get one at iPhone Settings → Accessibility → Spoken Content → Voices → English, e.g. **Zoe (Premium)** or **Ava (Premium)**. Apple doesn't let any app other than Siri use Siri's voice. The Premium voices are the closest.
- Directions **lower your music** while they speak (like Maps), and play even with the silent switch on.
- The screen stays on while navigating.

### Building it from Windows

Apple only lets iPhone apps be compiled on a Mac, so `.github/workflows/ios.yml` builds it on a free GitHub-hosted Mac:

1. Put this folder in a GitHub repository and push. The **iPhone app** workflow runs, or you can start it from the Actions tab.
2. When it finishes (about 10 minutes), download **LaneWise-iPhone** from the run. It contains `LaneWise-unsigned.ipa`.
3. Install it on your iPhone with one of these:
   - **Free:** [Sideloadly](https://sideloadly.io) on Windows, with the iPhone plugged in by USB. Sign in with your Apple ID in Sideloadly. On the phone, trust the developer (Settings → General → VPN & Device Management) and turn on Developer Mode (Settings → Privacy & Security). A free Apple ID's install **expires after 7 days**; re-run Sideloadly to refresh it.
   - **Paid ($99/year Apple Developer Program):** no 7-day limit, and you can use TestFlight. This needs signing set up in the workflow.

With a Mac: `npm run ios:sync`, then `npm run ios:open`. In Xcode, pick your team under Signing and press Run.

After changing the web code, `npm run ios:sync` copies the new build into `ios/`.

## Speed

- The map opens where you were last time (saved on your device, rounded to about 100 m) instead of a whole-country view. A quick, coarse location fix comes first, then a precise one.
- Search looks within about 150 km of you first. For a long trip, tap **Search all areas**. If nothing local matches, it widens on its own.
- Routes appear as soon as the router answers (about 1–1.5 s). Lane details (traffic lights, street names, carpool lanes) are looked up in parallel for every option and fill in a moment later, about 3 s in tests. Reroutes skip the slow carpool-lane lookup.
- Nothing is downloaded for places you aren't going. The map loads only what's on screen, and routing works per trip.

## Voice

LaneWise uses the most natural voice your browser offers. Settings → Voice lets you pick another and **Test** it.

- **Windows:** Microsoft Edge has the best voices (Aria, Jenny, Guy and other "Natural" neural voices). Chrome has "Google US English". Both need internet. Without it you get the old robotic Windows voices.
- **Android:** Chrome uses Google's speech engine, the same one Google Maps uses. If it sounds robotic: Android Settings → Text-to-speech → "Speech Services by Google", and install a high-quality English voice.
- **iPhone (home-screen web app):** Safari only gives web apps the voices built into iOS. Downloaded *Enhanced* and *Premium* voices such as Ava (Premium) are not listed, and neither is Siri's voice; this is a WebKit limitation with no fix released. Pick the best built-in voice in Settings → Voice. The **installed iPhone app** (below) uses iOS's own speech engine, so it *can* use downloaded Premium voices.

## How it decides which lane

`src/lane/` is a self-contained module (no DOM, no network) that can move to a native app.

1. **Route model.** Each intersection on the route has its lane count, the arrows painted on each lane (OSM `turn:lanes`), and what your route does there (straight, right, …).
2. **Lane alignment.** Lane numbers shift between intersections. A right-turn-only lane peels off and a new lane starts, a left pocket opens, a lane ends. `align.ts` works out which lane becomes which. Where the data doesn't say which side a lane was added or dropped on, that is marked as inferred.
3. **Backward plan.** From your next turn, `planner.ts` works backward: the fewest lane changes from each lane, with lanes that turn off, end, or are carpool/bus/bike-only counted as traps. A merge needs room: at least about 3.5 s of travel per lane, with a comfortable change taking about 7 s. It allows more on fast or busy roads and more again with the "earlier" settings. A change that doesn't fit is flagged **tight**, not forbidden.
4. **Change window.** Each lane change gets a window: it opens after the last trap for that lane and closes when there's no longer room to merge. You're told to move over as late as is comfortable inside that window. Once it closes you're never pushed to change lanes; you're told to keep going and it reroutes.
5. **Quick turns.** If another turn follows within 600 m, the plan covers both. So with double right-turn lanes it picks the one that sets up the next left.
6. **Never your lane.** Phone GPS can't tell which lane you're in, so LaneWise only says which lane to *be* in.

Lane advice and the spoken turn instructions come from the same plan, so they can't contradict each other. Speech is timed by speed, said once, and held back when a turn call is about to say the same thing.

### When data is missing

Each intersection is **known** (lane markings in the data), **assumed** (no markings, no traffic light, you go straight) or **unknown** (no markings at a light or at your turn).

- **Unknown turn:** no lane advice. The screen says "Lane info not available here" and you get plain directions. Turn-only lanes that *are* in the data before the turn are still mentioned.
- **Unknown light before a known turn:** the plan doesn't connect across it. You hear "No lane info at the next light. Watch for turn arrows."
- The route preview shows coverage, e.g. "Lane info: 13 of 13 lights, 9 of 12 turns", and marks trap spots in red, tight changes in orange and lights without data in grey.

## Data sources (all free, no key)

| What | Service | Notes |
|---|---|---|
| Routing and lane markings | [Valhalla](https://github.com/valhalla/valhalla) on the FOSSGIS public server | No live traffic, so ETAs say "without traffic". Fair use, best effort, no uptime guarantee. |
| Traffic lights, lane counts | Valhalla `trace_attributes` | One extra request per route. |
| Cross-street names | Valhalla `locate` | One extra request per route. Without it you hear "at the next light". |
| Carpool/bus/bike lanes | OSM tags via Overpass | Often busy. If it doesn't answer within 6 s the preview says it couldn't check. |
| Search | [Photon](https://photon.komoot.io) | Search-as-you-type, debounced, 3+ characters. |
| Map | [OpenFreeMap](https://openfreemap.org) vector tiles with MapLibre | Light and dark styles. |

Providers sit behind interfaces in `src/providers/types.ts` (`RoutingProvider`, `GeocodingProvider`). To swap one, write a class that returns the same `NavRoute` / `Place` shapes and change two lines at the top of `src/app/main.ts`. To use your own Valhalla or Photon server, set `VITE_VALHALLA_URL` / `VITE_PHOTON_URL` in `.env` (see `.env.example`).

**Why not Mapbox?** Its lane coverage tested slightly higher (66% vs 62% of lights) and it has live traffic. But its terms require a paid development licence for any app "primarily intended for use within vehicles", even for testing. Details are in `DATA_CHECK.md`.

## Privacy

LaneWise shares limited location information with the services it uses:
- Routing gets your start, destination, and on reroutes your current position and heading.
- Search gets what you type and a rough location to rank nearby results.
- Only when **Settings → Local weather** is enabled (off by default), the home scene requests cloud cover from [Open-Meteo](https://open-meteo.com/) using latitude and longitude rounded to one decimal place after a successful location fix. The free endpoint is for [non-commercial use](https://open-meteo.com/en/terms). Without a fix the sky follows the device clock.

Home, Work, recent places, settings and your last location (rounded to about 100 m, so the map opens in the right place) live in the browser's local storage. Settings → *Clear saved places and last location* removes them. There are no analytics.

## Known limits (honest list)

**Phone and PWA**
- **Screen lock stops guidance.** Mobile browsers pause GPS and JavaScript when the screen locks or you switch apps, and speech stops too. LaneWise asks the browser to keep the screen on (Wake Lock: Chrome 84+, Safari 16.4+), but you must leave it in the foreground. The **iPhone app** fixes this (see above).
- **Speech starts only after a tap.** iOS and Android need the Start tap, which LaneWise handles. Some Android phones have no offline voice installed, in which case there's no speech.
- **Self-signed HTTPS** works for GPS in normal browsing on Android and iPhone in my understanding, but I couldn't test it on a real phone. Installing to the home screen needs the trusted tunnel above.
- GPS is often off by 5–15 m and lags in cities. Turn timing is tuned for that, but tall buildings can make it jumpy.

**Data**
- **Lane data covers about 6 in 10 traffic lights** on the routes I tested, varying from 13% (Houston) to 94% (Boston). See `DATA_CHECK.md`. You can improve your own routes by adding `turn:lanes` in OpenStreetMap: https://wiki.openstreetmap.org/wiki/Key:turn. Changes show up once the public server updates its data.
- No live traffic, so ETAs use typical speeds.
- "Busy road" is estimated from speed, lane count and road class, not live congestion.
- Where a lane is added or dropped without markings, the side is assumed (right, in right-hand traffic) and noted as inferred.
- Minor junctions without a light and without markings are assumed to be pass-through.
- The public servers can be slow or down. Overpass in particular often times out; then carpool lanes can't be checked.

**iPhone app**
- **Not yet compiled or tested on a real iPhone.** It was written and configured on Windows, where iOS apps can't be built. The first GitHub build may need a fix; send me the error log if it fails.
- Background GPS and speech with the screen locked are set up as iOS requires, but are unverified until tested on a phone.
- Free-Apple-ID installs expire every 7 days.

**Not built yet**
- Multi-stop trips, offline maps, lane advice on roundabouts, and left-hand-traffic tuning (the logic supports it but it's untested).

## Project layout

```
ios/             the iPhone app project (Capacitor; open in Xcode on a Mac, or build with the GitHub workflow)
src/app/native.ts  iPhone-app GPS and keep-awake, with browser fallbacks
src/lane/        lane planner, wording and voice timing (pure TypeScript, portable)
src/geo/         polyline and distance helpers
src/providers/   Valhalla routing, Photon search, provider interfaces
src/sim/         demo scenarios, synthetic map drawing, drive simulator
src/app/         the web UI: screens, map, lane strip, GPS, voice, rerouting
tests/           unit tests; tests/__transcripts__/ holds the spoken guidance for each demo
tools/           coverage checks on real routes, headless UI check, icon generator
DATA_CHECK.md    lane data coverage results that decided the provider
```

Other scripts:
- `node tools/coverage-compare.mjs` re-measures lane coverage on the 11 test routes.
- `node tools/ui-check.mjs <outdir>` drives the app headless in Chrome with `npm run dev` running and saves screenshots.
- `npx vitest run --config vitest.live.config.ts` runs a live call to the routing server and refreshes the test fixture.
