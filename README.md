<p align="center">
  <img src="assets/logo/logo-dark.png" alt="SkySentra logo" width="220" />
</p>

# SkySentra

**See the smoke before it reaches you.**

SkySentra is a static web prototype (**India Overview · Deep Pilot: Dhanbad**) that tracks active satellite fire clusters across India, projects a 2-hour downwind smoke cone using live wind data, flags mapped schools, hospitals, and clinics inside the plume, and compares the shortest road route against a cleaner detour.

- **Who it is for:** **School/hospital safety officer + parents** who need fast, honest downwind exposure alerts and cleaner evacuation/commute routes.
- **Validation testbed:** **Dhanbad / Jharia Coalfield, Jharkhand** is an underground chronic coal-fire seam used as a **validation testbed** to test smoke-cone, facility exposure, and detour logic for sudden fires (it is not presented as a surprise wildfire).
- **Live demo:** [https://karthik4432n.github.io/SkySentra/](https://karthik4432n.github.io/SkySentra/)
- **Repository:** [https://github.com/karthik4432n/SkySentra](https://github.com/karthik4432n/SkySentra)

## Screenshots

### Live Map
![SkySentra Live Map](screenshots/v3_desktop_live_default.png)

### Exposure + Detour
![SkySentra Exposure and Detour](screenshots/v3_desktop_detour_default.png)

### Action Brief (default short view)
![SkySentra Action Brief default](screenshots/v3_desktop_brief_default.png)

### Action Brief (click-to-expand view)
![SkySentra Action Brief expanded](screenshots/v3_desktop_brief_expanded.png)

## Snapshot Highlights

- **India detections (strict boundary polygon):** `877` VIIRS NOAA-20 and `39` MODIS C6.1 hotspots grouped into `401` clusters (`14` dual-confirmed).
- **Featured validation testbed (Dhanbad / Jharia Coalfield, Jharkhand):** Chronic underground coal-fire seam with `56` VIIRS hotspots + `1` MODIS match (`33%` conf, `~10h` gap), honestly labeled **Dual-sat matched · Medium**.
- **Cone exposure (default 330° wind -> SSE, 13.0 km):** `7` real OpenStreetMap sites (`3 schools, 3 hospitals, 1 clinic`).
- **Route comparison (OSRM real roads):** Shortest `22.59 km` (`33.3 min`, `22.5 min` in smoke) vs clean detour `31.72 km` (`48.2 min`, `0.0 min` in smoke), saving `22.5 min` of smoke exposure.
- **Nearest valid air quality proxy:** `Tata Stadium, Jorapokhar - JSPCB` (`5.44 km`), NAQI `120` (PM2.5 sub-index `112`; sub-index on `0–500` scale feeds overall NAQI).
- **Population estimate (saved SSE polygon):** `182,529` people in `43.09 km²` (WorldPop v3 2025).

## Run Locally

No install or build step is required.

1. Open `index.html` directly in a modern browser, or serve the folder statically (for example, with any local HTTP server).
2. Rebuild `data/snapshot.js` from the cached raw files in `data/`:
   ```bash
   node build-snapshot.js
   ```
3. Run the plume engine unit tests:
   ```bash
   node tests/plume-engine.test.js
   ```

## Data Sources (11)

| Source | Status | Details |
| --- | --- | --- |
| NASA FIRMS VIIRS N20 | Cached | `877` India / `1,739` South Asia CSV detections (`2026-12-31 21:16Z`) |
| NASA FIRMS MODIS C6.1 | Cached | `39` India / `105` South Asia CSV detections; `14` dual-confirmed clusters |
| Open-Meteo Wind | Live / Cached | `6.5 km/h` from `330°` (`SSE`), gusts `21.2 km/h`; drives 2D smoke cone |
| Open-Meteo Air Quality | Model | US AQI `171`, PM2.5 `34.0 µg/m³` (grid model, not a ground sensor) |
| CPCB Community Proxy | Live / Cached | `india-air-quality-api.vercel.app/v1/aqi/latest?limit=1000` (`598/598`); Jorapokhar `5.44 km`, NAQI `120` |
| OSM Overpass | Cached | `128` named sites (`131` elements); `7` inside Dhanbad SSE cone |
| OSRM Driving Routes | Cached | Real road paths: `22.59 km` shortest vs `31.72 km` detour |
| WorldPop v3 (2025) | Estimate | `182,529` people in saved `43.09 km²` SSE polygon (Global2 R2025A, 100 m) |
| NDMA SACHET CAP | Cached | `100` links checked; `0` matches for Dhanbad/Jharkhand |
| IMD INSAT-3D IR1 | Cached | `679.5 KiB` (`695,774 B`) IR1 weather satellite context image |
| ISRO MOSDAC INSAT Fire/MIR | Blocked | Timed out during capture; architecture slot only (no fake fire points) |

## Voice Alert Architecture

- **Current prototype (zero-key fallback):** Uses the browser's built-in **Web Speech API** (`speechSynthesis`). If the device lacks a voice for the chosen regional language (`hi-IN`, `ta-IN`, `te-IN`), the UI warns honestly before/during playback and shows the localized transcript instead of claiming native-language audio finished.
- **Phase 2 / production plan:** Server-side **ElevenLabs TTS** integration for natural regional-language alerts (Hindi, Tamil, Telugu) — no live ElevenLabs calls or API keys are included in this static prototype.

## Honest Limits

- **India boundary polygon:** Uses a simplified 136-vertex national outline that drops neighboring border clusters (Pakistan, Myanmar, Bhutan) and may omit tiny coastal edges.
- **Jharia validation testbed:** Dhanbad / Jharia is a chronic underground coal-fire seam used to validate cone, exposure, and detour logic for sudden fires, not a sudden wildfire alert.
- **2D smoke cone:** Flat sector approximation based on surface wind speed and direction; does not model terrain, plume rise, or 3D atmospheric dispersion.
- **CPCB proxy:** Uses a community-hosted API (`0-500` NAQI sub-indices, where the PM2.5 sub-index contributes to overall NAQI), not an official Government of India host; distant stations (`> 25 km`) and truncated responses trigger an explicit warning.
- **Model air quality:** Open-Meteo AQI values are gridded model outputs, shown separately from ground proxy readings.
- **WorldPop 2025 estimate:** Cached for the default `330°` wind at `6.5 km/h` (`43.09 km²` SSE polygon) and not dynamically re-queried when direction or wind speed changes.
- **Non-Dhanbad clusters:** Refresh fetches live wind, model AQI, and nearest CPCB station for the selected cluster's coordinates; OSM facilities, OSRM routes, and WorldPop stay labeled as Dhanbad C-1 reference snapshots.
- **No invented headcounts:** Only real OSM facility names, types, distances, and ETAs are shown; zero estimated student or patient counts are fabricated.
- **Blocked feed:** ISRO MOSDAC INSAT Fire/MIR timed out during capture and is marked `BLOCKED` with no placeholder detections.
