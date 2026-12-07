# signalk-route-comfort

A [Signal K](https://signalk.org) server plugin that says what conditions on board will be like on each segment of a sailing route, using wind and wave forecasts, and explains why: which wave system, from which angle, at what period and steepness. It keeps true safety hazards apart from discomfort, each by kind, so the skipper can decide. It shows departure times side by side in time order, and on upwind or downwind legs it shows both tacks.

> **Advisory only.** Results come from forecasts and from provisional rules of thumb. They don't guarantee conditions, and they don't replace a skipper's judgment. The plugin never steers, never sets a course and never talks to an autopilot.

## What it does

- Splits a Signal K route into short segments and estimates when the boat reaches each one, from a polar file or a fixed fallback speed. Upwind and downwind legs are sailed at the best VMG angle, and both tacks or gybes are rated.
- Fetches wind and wave forecasts from [Open-Meteo](https://open-meteo.com/) for the whole passage window and caches them.
- Describes every segment in plain language (point of sail, wind, the wave systems that matter and where they hit the boat), and shows the reasoning behind it.
- Reports safety hazards (severity caution or warning) separately from discomfort (moderate or high, by kind). Every hazard and discomfort level carries a reason with the actual numbers, for example "2.9 m primary swell at 10.8 s ahead (steepness 0.016)".
- Shows each departure in time order, with no score, no ranking and no "best departure". A card has a safety badge (`Hazard: warning`, `Hazard: caution` or `No hazards found`, never "safe") and one discomfort chip per kind that reaches moderate or worse. These are readouts, not a score, and they are never added together. A departure that runs past the end of the forecast, or through a place or time with no wind forecast or no breakdown of the sea, shows its forecast gaps beside the badge.
- Builds a boat profile for each assessment. Each figure comes from the first source that has it: your settings, the boat's own Signal K data, the boat model you chose from a built-in list, or an estimate. The assessment records which source won, and the web app shows where two sources disagree.
- Stores each assessment as a `routeAssessments` resource. If you allow it in the settings, the web app's **Show on chart** button draws one departure's flagged segments in Freeboard-SK as notes and regions, and **Clear from chart** removes them.
- Includes a small web app: pick a route and departures, then compare the departures, read each segment's description and reasons, switch tacks, and see conditions over time.

Nothing runs in the background. The plugin only works when you ask for an assessment, so it stays light enough for a Raspberry Pi.

## Forecast data and its terms

Forecasts come from [Open-Meteo.com](https://open-meteo.com/):

- **Free for non-commercial use only.** Commercial use needs an Open-Meteo subscription. The plugin uses the free API and has no setting for a commercial API key.
- **Licensed CC BY 4.0.** The web app credits Open-Meteo and the model behind each forecast it used:
  - waves: Météo-France MFWAM (`meteofrance_wave`);
  - wind: NOAA GFS and HRRR (`gfs_seamless`, the default) or whichever model you choose;
  - total wave height, where MFWAM has none: ECMWF WAM (`ecmwf_wam025`).
- The free API is limited per IP address (under 10,000 calls a day). One assessment makes a handful of batched calls, and forecasts are cached for an hour by default.

The advisory line on every assessment names each model and its run time, or says the run time is unknown. It never guesses one.

## Thresholds are untested starting points

The safety and discomfort thresholds (wave heights, steepness, the seasickness incidence levels, gust limits and so on) are rules of thumb from the design, not values tested against real passages. Three presets are provided: `conservative`, `moderate` (the default) and `bold`. You can override any single threshold in the settings. Treat the results as a prompt to look closer, not as a verdict.

Two things worth knowing:

- Roll resonance is always checked. Without a roll period you entered, the plugin estimates one from the boat's dimensions and says so; an entered period replaces the estimate, and lets the heavy rolling hazard reach warning instead of stopping at caution.
- A swell on the quarter is not ignored just because it is long and gentle. Rolling discomfort reads high when a beam or quarter sea is met within 20% of the roll period, and moderate within 40%. On a broad reach or run, a quartering or following sea of 2 m or more (moderate preset; 1.5 m conservative, 2.5 m bold) reads moderate as "rolly downwind". Only when the resonant sea is also steep enough to break is it a safety hazard (heavy rolling). These limits may not match how your boat feels.

## Install

On a Signal K server (version 2 or later, Node 22 or later), install **Route Comfort** from the App Store. Then, under **Server → Plugin Config**:

1. Enable **Route Comfort**.
2. Enter your boat's details. At the least, set the fallback speed, and either the length overall or a boat model (or have the length in Signal K). A polar file makes the timing much better.
3. Open **Webapps → Route Comfort**. The web app is only listed while the plugin is enabled.

Running an assessment needs a Signal K user with read/write access. Reading saved assessments needs read access.

## Settings

Settings use the units sailors use: knots, nautical miles, degrees, metres and hours. Internally everything is SI.

| Setting | Default | Notes |
| --- | --- | --- |
| Boat: length overall, waterline length, beam, draft (m), displacement, ballast (kg), design year, keel type, CE design category | none | Each is optional. A figure left blank comes from Signal K, then the boat model, then an estimate, and the assessment records which. |
| Boat: model | none | A model from the built-in list. It fills any figure not entered here or in Signal K. The list, `data/sailboats.json`, is from Wikipedia under CC BY-SA 4.0; see [data/README.md](data/README.md). |
| Boat: assumed GM (m) | 1 | Used to estimate a roll period nobody entered. |
| Boat: polar file path | none | ORC/OpenCPN CSV: a header row of wind speeds (kn), then one row per wind angle (degrees). Separators can be commas, semicolons or tabs. **Decimal commas are not supported** (`5,4` for 5.4 kn): convert them to points first. The file is rejected with a clear error otherwise, and the fallback speed is used. |
| Boat: fallback speed (kn) | 5 | Used without a polar, and when motoring. |
| Boat: minimum sailing speed (kn) | 3 | Below this speed along the leg, the segment is motored at the fallback speed. |
| Boat: natural roll period (s) | none | Your own figure, used in place of the estimate. The roll checks run either way. |
| Tolerance: preset | moderate | `conservative`, `moderate` or `bold`. |
| Tolerance: threshold overrides | none | Each field shows the moderate value in its description. Overrides for limits that no longer exist are ignored, with a warning. |
| Longest segment (nm) | 5 | |
| Longest segment at the fallback speed (minutes) | 60 | The segment length is the smaller of the two. |
| Departures to compare (hours from now) | 0, 6, 12, 24 | Used when a request gives no departures. At most 12. |
| Longest passage (hours) | 72 | |
| Keep forecasts for (minutes) | 60 | |
| Wind forecast model (Open-Meteo) | `gfs_seamless` | Any Open-Meteo forecast model name. |
| Allow drawing an assessed departure on the chart | off | Lets the web app's **Show on chart** button write notes and regions to Freeboard-SK for the segments with a hazard or discomfort. It draws one departure at a time, and drawing again replaces the route's earlier notes. **Clear from chart** works even with this off. Nothing is drawn unless you press the button. |

### Sail plan

The plan says which step of your sail inventory each segment needs and when to reef. The settings are under **Boat → Sail plan (reefing)**.

| Setting | Default | Notes |
| --- | --- | --- |
| Reef point: apparent wind (kn) | none (18 kn) | **The most reliable input.** The apparent wind at which you put in the first reef. Reef points are sustained wind, not gusts. Without it a default for a typical cruising monohull is used, and the advice says so. |
| Reef point: heel you carry there (°) | 20 | Used only with the reef point. |
| Sail steps | full sail, first reef (0.85), second reef (0.72), second reef with a reduced headsail (0.55) | Your inventory from full sail down, each as a fraction of full sail area, strictly decreasing. |
| Downwind reef points: true wind (kn) | 25, 32, 38 | One per step after full sail. With your own steps and no list, the defaults cover as many steps as they reach, then 6 kn more for each extra step. |
| Keep a reef in for at least (h) | 2 | Short lulls do not shake a reef out. Going up a step is never delayed. |
| Reef before dusk: look ahead (h) | 4 | |
| Hold reefs until daylight | on | |

The reef point only calibrates the heel model; it does not set when you reef. That comes from your heel tolerance (**Tolerance**), so a bolder tolerance reefs later. The old heel wind limits (`heelModerateAwsKn`, `heelHighAwsKn`) are ignored, with a warning. Reefing's effect on speed is not modelled: timing assumes your polar's speeds.

## REST API

The web app uses these. Plugin routes are under `/plugins/signalk-route-comfort`.

- `POST /assess`, with body `{ "routeId": "<route id>", "departures": ["2026-12-04T15:00:00Z", …], "tolerance": { "preset": "conservative" } }`. Only `routeId` is required. It returns `{ assessmentId, assessment }`. Needs read/write access, and runs one assessment at a time: a second request gets `429` until the first finishes.
- `GET /assessments?routeId=<id>`: a list of saved assessments, newest first.
- `GET /assessments/<id>`: one saved assessment.
- `GET /capabilities`: what the plugin may do, as `{ "chartDrawing": true }`, so the web app can hide the chart buttons when drawing is off. Needs read access.
- `POST /assessments/<id>/chart`, with body `{ "departure": "2026-12-04T15:00:00Z" }`: draws that departure on the chart in Freeboard-SK, replacing the route's earlier notes. Returns `204`. Needs read/write access and the drawing setting on.
- `DELETE /chart/<routeId>`: removes the route's notes and regions from the chart. Returns `204`. Needs read/write access.
- `GET /signalk/v2/api/resources/routeAssessments`: the same documents, through the Resources API.

## Development

The plugin is strict TypeScript. `src/core` is a pure core with no I/O and no clock. Forecast access sits behind the `SeaStateSource` interface in `src/sources`. The Signal K layer is in `src/plugin`, and the Preact web app is in `web/`.

```sh
npm install
npm run check   # typecheck, lint and all tests (no network: the tests use recorded fixtures)
npm run build   # dist/ (the plugin) and public/app.js (the web app)
```

### Local Signal K server in Docker

`compose.yaml` runs `signalk/signalk-server` on <http://localhost:3000>, bound to this machine only. It plays sample NMEA 0183 data, so there is a boat moving. The repository is mounted read-only at `/plugin`, and server data is kept in `dev/signalk-data/`, which git ignores. Freeboard-SK is included in the image.

1. Build, then start the server:

   ```sh
   npm run build
   docker compose up -d
   ```

2. Open <http://localhost:3000> and create the admin user. Signal K asks for one on first visit, because the image runs with security on.

3. Link the plugin into the server, once, then restart:

   ```sh
   docker compose exec signalk sh -c 'cd ~/.signalk && npm install /plugin'
   docker compose restart signalk
   ```

   `npm install` of a folder makes a symlink, so the server loads `dist/` and `public/` straight from your checkout.

4. Under **Server → Plugin Config**, enable **Route Comfort**. **Webapps → Route Comfort** then appears.

After changing code, run `npm run build` and `docker compose restart signalk`. For web-app-only changes, `npm run build:web` and a browser reload are enough.

### Loading the fixture routes

The design's two test routes are in `test/fixtures/routes/`:

- `puget-sound.json`: Shilshole → Point Wilson → Port Angeles → Neah Bay.
- `offshore-newport.json`: Neah Bay → 100 nm offshore → Newport, OR.

Draw them in Freeboard-SK, or post them through the Resources API with a token:

```sh
TOKEN=$(curl -s -X POST -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<your password>"}' \
  http://localhost:3000/signalk/v1/auth/login | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

for f in test/fixtures/routes/*.json; do
  curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    --data-binary @"$f" http://localhost:3000/signalk/v2/api/resources/routes
done
```

Then pick a route in the web app and run it.

### Without Docker

With a Signal K server installed natively:

```sh
npm run build
npm link                                   # in this repository
cd ~/.signalk && npm link signalk-route-comfort
```

Restart the server, then enable the plugin as above.

## License

Apache-2.0. Forecast data © Open-Meteo.com and the model providers above, CC BY 4.0.
