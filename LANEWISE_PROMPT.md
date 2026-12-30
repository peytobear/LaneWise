# LaneWise: a navigation app that tells you which lane to be in, early

Build this app in this folder (`C:\Users\peyto\Projects\LaneWise`). "LaneWise" is a working name.

## The problem
My nav app says something like "in 1 mile, turn right", so I move to the right lane early. But at a light *before* my turn, that lane becomes right-turn-only. I had no warning, traffic is too heavy to get back over, and I'm forced off my route.

Normal apps mostly show lanes for the next turn. I want an app that looks at **every intersection between me and my turn** and tells me the lane that works for the whole stretch.

## What I want
Turn-by-turn navigation like Google Maps or Apple Maps, with search, directions, ETA and voice, plus continuous lane advice:
- "Stay in the middle lane." (3 lanes)
- "Use the second or third lane from the left." (4 lanes)
- "Don't move to the right lane yet. It's right-turn-only at Oak Street."
- "After Oak Street, move to the right lane. Your turn is in a quarter mile."

## Platform
Start with a mobile-first installable web app (PWA) in TypeScript, so I can test it on my phone's browser. Keep the lane logic in its own module with no UI dependencies, so it can move to a native app later. Phone GPS needs HTTPS, so include a simple way to open it on my phone. Tell me about real PWA limits, such as GPS and voice stopping when the screen locks.

## Data
- I need lane data at every intersection on the route, including ones where I go straight. OpenStreetMap has `lanes`, `turn:lanes` and `change:lanes` tags. OSRM, Valhalla and the Mapbox Directions API can return lane information per intersection.
- Check the current docs for coverage, cost, limits and terms, then pick one and briefly say why. Prefer something free for a personal project. Put the provider behind an interface so it can be swapped.
- Get live traffic for the ETA if the provider has it. If not, label the ETA as "without traffic".
- Keep API keys in a git-ignored `.env`. If a key or account is needed, tell me exactly what to sign up for. Don't invent a key.

## Lane planner (the most important part)
1. For the route ahead, list each intersection with its lane count, the allowed movements per lane, and the movement my route needs.
2. Work **backward from my next turn** to find which lanes keep me on route through each intersection. Handle lanes that appear, end, split or merge, since lane numbers shift between road segments.
3. Choose the lane or lanes that need the fewest changes and avoid being trapped in a turn-only or ending lane.
4. If I must change lanes, find the best window: after the last trap lane, but with enough distance to merge. Base the distance on speed and number of lanes to cross, and warn earlier on busy or fast roads.
5. Look past the next turn too. If two turns are close together, choose the turn lane that sets up the second one.
6. Treat HOV, bus and bike lanes as unavailable unless I turn on carpool.

Phone GPS usually can't tell which lane I'm in. Never claim to know my lane. Say which lane to **be** in.

## When lane data is missing
Many streets have incomplete lane data. Never guess and present it as fact. Track confidence for each intersection, say "lane info not available here" or stay quiet when it's unknown, and fall back to normal directions. Real signs and road markings always win.

## Screens
- **Search:** destination search, current location, recent places, saved Home and Work.
- **Route preview:** map, route options, ETA, distance, and any tricky trap-lane spots marked.
- **Driving:** map that follows me, the next turn, and a big lane strip with recommended lanes highlighted and trap lanes marked. Show ETA, time left and speed. Large text, high contrast, automatic dark mode.
- **Settings:** voice on/off, how early to warn, avoid tolls/highways, carpool, units.

## Voice and safety
- Short spoken instructions, timed by speed, with no repeats or chatter. Lane advice and turn directions must never contradict each other.
- Everything should work hands-free once driving starts. No typing or popups while moving.
- If I miss a turn, reroute calmly. Never push a last-second lane change; reroute instead.
- Keep location data on my device, apart from what the routing provider needs.

## Testing
- Unit test the lane planner, including: my exact problem (right turn in 1 mile, right lane is right-turn-only at an earlier light); 3-lane and 4-lane roads; a lane that ends; a new turn pocket; two quick turns; double turn lanes; and missing data.
- Add a drive simulator that plays a route without GPS, so I can see and hear the guidance at my desk. Include a demo of my exact problem.
- Test some real routes and report honestly how much of them had lane data.

## Order of work
1. Check the data source on real routes first, since the whole app depends on it. If coverage is too poor, stop and tell me before building the rest.
2. Lane planner and its tests.
3. Simulator and driving screen.
4. Search, route preview, live GPS, voice and rerouting.
5. README with setup, how to open it on my phone, and known limits.

Make reasonable choices without asking about small things. At the end, tell me what works, what you tested and what you couldn't test.
