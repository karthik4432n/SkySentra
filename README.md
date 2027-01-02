<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/logo-transparent-for-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo/logo-transparent-for-light.png" />
    <img alt="SkySentra logo" src="assets/logo/logo-transparent-for-light.png" width="260" />
  </picture>
</p>

# SkySentra

**See the smoke before it reaches you.**

SkySentra is a static web prototype (**India Overview · Deep Pilot: Dhanbad**) that tracks active satellite fire clusters across India, projects a 2-hour downwind smoke cone using live wind data, flags mapped schools, hospitals, and clinics inside the plume, and compares the shortest road route against a cleaner detour.

- **Who it is for:** **School/hospital safety officer + parents** who need fast, honest downwind exposure alerts and cleaner evacuation/commute routes.
- **Validation testbed:** **Dhanbad / Jharia Coalfield, Jharkhand** is an underground chronic coal-fire seam used as a **validation testbed** to test smoke-cone, facility exposure, and detour logic for sudden fires (it is not presented as a surprise wildfire).
- **Live demo:** [https://karthik4432n.github.io/SkySentra/](https://karthik4432n.github.io/SkySentra/)
- **Repository:** [https://github.com/karthik4432n/SkySentra](https://github.com/karthik4432n/SkySentra)
- **Pitch deck:** [SkySentra-KAIROS.pptx](SkySentra-KAIROS.pptx) · [SkySentra-KAIROS.pdf](SkySentra-KAIROS.pdf)
- **Demo video:** [SkySentra-Demo.mp4](SkySentra-Demo.mp4)

## Screenshots

### Live Map
![SkySentra Live Map — Dhanbad India Overview](screenshots/live_map_dhanbad.png)

### Exposure + Detour — Jakhal (NCR-NW)
![SkySentra Exposure and Detour — Jakhal](screenshots/detour_jakhal.png)

### Action Brief
![SkySentra Action Brief — Dhanbad](screenshots/action_brief_dhanbad.png)

## Snapshot Highlights

- **India detections (strict boundary polygon):** `877` VIIRS NOAA-20 and `39` MODIS C6.1 hotspots grouped into `401` clusters (`14` dual-confirmed).
- **Featured validation testbed (Dhanbad / Jharia Coalfield, Jharkhand):** Chronic underground coal-fire seam with `56` VIIRS hotspots + `1` MODIS match (`33%` conf, `~10h` gap), honestly labeled **Dual-sat matched · Medium**.
- **Second pilot city (Jakhal, Fatehabad, Haryana — NCR-NW):** `cluster-166` (`29.78667, 75.80505`), `189 km` NW of Delhi, `53.59 MW` max FRP, `2` MODIS matches (up to `100%` conf, `2.1h` gap, **Dual-sat matched · High**). `10` real OSM sites in default `302° -> ESE 14.0 km` cone (`8 hospitals, 2 clinics`), nearest valid CPCB proxy `Huda Sector, Fatehabad - HSPCB` (`45.30 km`, flagged distant), OSRM detour `35.93 km / 66.9 min` (`4.2 min` smoke) vs shortest `23.53 km / 43.8 min` (`22.3 min` smoke) saving **`18.1 min`** smoke. WorldPop API returned HTTP 404 (`UNAVAILABLE`, zero fake population numbers).
- **Cone exposure (default 330° wind -> SSE, 13.0 km):** `7` real OpenStreetMap sites (`3 schools, 3 hospitals, 1 clinic`).
- **Route comparison (OSRM real roads):** Shortest `22.59 km` (`33.3 min`, `22.5 min` in smoke) vs clean detour `31.72 km` (`48.2 min`, `0.0 min` in smoke), saving `22.5 min` of smoke exposure.
- **Nearest valid air quality proxy:** `Tata Stadium, Jorapokhar - JSPCB` (`5.44 km`), NAQI `120` (PM2.5 sub-index `112`; sub-index on `0–500` scale feeds overall NAQI).
- **Population estimate (saved SSE polygon):** `182,529` people in `43.09 km²` (WorldPop v3 2025).

## Backtest (10 Real Days)

**Result:** **4 Match · 4 Partial · 2 Miss** (zero cherry-picking; mechanically graded)

- **Selection:** 7 consecutive days (`2026-12-25`..`2026-12-31`) picking the daily highest-FRP detection inside our strict India polygon from NASA FIRMS public 7-day CSV + 3 documented 2024 India fire events.
- **Grading rule:** `Match` = downwind PM2.5 rose `>= +10 µg/m³` OR `>= +10%` in `+1..+3h` window with `< 1.0 mm/h` rain. `Partial` = modest rise (`0 < delta < +10 µg/m³` and `< +10%`) OR elevated regional haze (`>= 35 µg/m³`) without a sharp spike. `Miss` = PM2.5 dropped (`<= 0`) with low baseline, heavy rain (`>= 1.0 mm/h`), or missing data.

| Date | Place | Source / FRP | Cone / Target | ETA | Observed PM2.5 Δ | Verdict | Honest reason |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-25 (`08:58Z`) | Mhow Tahsil, Indore, Madhya Pradesh | VIIRS N20 (`31.6 MW`) | `19.8 km NNW` @ `16.8 km` | `102 min` | `43.8→42.1 (-1.7 µg/m³)` | **Partial** | Regional haze already elevated (`43.8 µg/m³`) with `-1.7 µg/m³` delta (no distinct plume spike). |
| 2026-12-26 (`06:58Z`) | Wanching, Nagaland | VIIRS N20 (`52.9 MW`) | `6.8 km S` @ `6.0 km` | `106 min` | `8.9→12.5 (+3.6 µg/m³)` | **Match** | Downwind PM2.5 rose `+3.6 µg/m³` (`+40.4%`) in `+1..+3h` window. |
| 2026-12-27 (`08:20Z`) | Bavla Taluka, Ahmedabad, Gujarat | VIIRS N20 (`49.2 MW`) | `22.6 km SSE` @ `19.2 km` | `102 min` | `19.4→18.6 (-0.8 µg/m³)` | **Miss** | Downwind PM2.5 dropped (`-0.8 µg/m³`, `-4.1%`); `0.1°` grid model missed localized plume or boundary-layer lifted. |
| 2026-12-28 (`06:22Z`) | Nagaland/Sagaing border sliver (`26.50°N, 95.12°E`) | VIIRS N20 (`86.3 MW`) | `8.0 km SE` @ `6.8 km` | `102 min` | `12.5→17.0 (+4.5 µg/m³)` | **Match** | Downwind PM2.5 rose `+4.5 µg/m³` (`+36.0%`) in `+1..+3h` window. Simplified 136-vertex border polygon included a sliver just across eastern border (Hokyet, Sagaing, Myanmar). |
| 2026-12-29 (`07:41Z`) | Mon, Nagaland | VIIRS N20 (`342.0 MW`) | `6.0 km SE` @ `6.0 km` | `150 min` | `25.3→36.1 (+10.8 µg/m³)` | **Match** | Downwind PM2.5 rose `+10.8 µg/m³` (`+42.7%`) in `+1..+3h` window. |
| 2026-12-30 (`07:24Z`) | Manja, Karbi Anglong, Assam | VIIRS N20 (`73.2 MW`) | `14.2 km E` @ `12.1 km` | `102 min` | `22.2→23.1 (+0.9 µg/m³)` | **Partial** | Modest downwind rise (`+0.9 µg/m³`, `+4.1%`), below `+10 µg/m³`/`+10%` spike threshold. |
| 2026-12-31 (`21:12Z`) | Jakhal, Fatehabad, Haryana | VIIRS N20 (`53.6 MW`) | `13.0 km SE` @ `11.0 km` | `102 min` | `103.1→101.3 (-1.8 µg/m³)` | **Partial** | Regional haze already elevated (`103.1 µg/m³`) with `-1.8 µg/m³` delta (no distinct plume spike). |
| 2024-11-03 (`08:00Z`) | Punjab/Haryana Stubble Belt (Fatehabad/Sangrur) | Doc event (NASA EO) | `6.0 km E` @ `6.0 km` | `157 min` | `52.2→49.5 (-2.7 µg/m³)` | **Partial** | Regional haze already elevated (`52.2 µg/m³`) with `-2.7 µg/m³` delta. Exact single-pixel FRP requires FIRMS MAP_KEY. |
| 2024-04-21 (`13:00Z`) | Ghazipur Landfill, East Delhi | Doc event (news/sat) | `13.0 km E` @ `11.0 km` | `102 min` | `21.5→30.7 (+9.2 µg/m³)` | **Match** | Downwind PM2.5 rose `+9.2 µg/m³` (`+42.8%`) in `+1..+3h` window. |
| 2024-04-15 (`08:00Z`) | Nainital / Pauri Garhwal, Uttarakhand | Doc event (IIRS/FIRMS) | `23.8 km ENE` @ `20.2 km` | `102 min` | `28.5→27.4 (-1.1 µg/m³)` | **Miss** | Downwind PM2.5 dropped (`-1.1 µg/m³`, `-3.9%`); `0.1°` grid model missed localized fire / regional peak window note. |

> NASA FIRMS 7-day public CSV + Open-Meteo historical grid model archive (not ground CPCB sensors). Free FIRMS MAP_KEY required for multi-year pixel archive.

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

- **Pre-recorded neural clips (default Dhanbad cone, zero key):** Four natural regional-language MP3 clips generated with free **Edge Neural TTS** (`en-IN-NeerjaNeural`, `hi-IN-SwaraNeural`, `ta-IN-PallaviNeural`, `te-IN-ShrutiNeural`) saved locally under `assets/voice/`.
- **Browser fallback (custom wind/cities):** Falls back to the browser's built-in **Web Speech API** (`speechSynthesis`) when viewing another city, a non-default cluster, or an adjusted wind angle/speed. If a device lacks a voice for the chosen regional language, the UI warns honestly and shows the localized transcript.
- **Finale Plan / production roadmap:** Server-side **ElevenLabs TTS** integration for dynamic real-time regional-language alerts — no live ElevenLabs calls or API keys are included in this static prototype.

## Honest Limits

- **India boundary polygon:** Uses a simplified 136-vertex national outline that drops neighboring border clusters (Pakistan, Myanmar, Bhutan) and may omit tiny coastal edges or include tiny border slivers (such as the `2026-12-28` Sagaing, Myanmar point in the backtest).
- **Diurnal satellite blind spot (iFOREST 2025):** According to iFOREST's 2025 stubble-burning report ([iforest.global/event/stubble-burning-status-report/](https://iforest.global/event/stubble-burning-status-report/)), `>90%` of large Punjab fires shifted past 3 PM, outside MODIS/VIIRS `10:30–13:30` overpass windows — afternoon/evening agricultural burns can be missed by morning-only satellite passes.
- **Sadhanwas village context (`cluster-166`):** `cluster-166` (`29.78667, 75.80505`) lies near Sadhanwas, Jakhal tehsil, Fatehabad, Haryana (`13.26 km` NW of Tohana); treated honestly as an unconfirmed transient burn (`0` hits Dec 25–30) with 3-satellite detection across NOAA-21, NOAA-20, and MODIS Aqua.
- **OSM data quirks (inherited verbatim):**
  - `Civil Hospital, Barwala` (`node/6997700254` in `data/overpass_jakhal.json`) is mislabeled at Tohana/Kamalwala coordinates (`29.7053641, 75.9074512`, `addr:subdistrict: Tohana`, `addr:full: "New Sabji Mandi Barwala, Opp, Hisar - Tohana Road, Tohana"`) in upstream OpenStreetMap.
  - Rural school under-mapping near Jakhal/Sadhanwas: only `2` unnamed `amenity=school` ways appear within `15 km` of `cluster-166` (at `12.61 km` and `14.28 km`).
  - `Kids Graden Secondary School` spelling in Dhanbad comes verbatim from upstream OpenStreetMap (`data/overpass_dhanbad.json`).
- **Jharia validation testbed:** Dhanbad / Jharia is a chronic underground coal-fire seam used to validate cone, exposure, and detour logic for sudden fires, not a sudden wildfire alert.
- **2D smoke cone:** Flat sector approximation based on surface wind speed and direction; does not model terrain, plume rise, or 3D atmospheric dispersion.
- **CPCB proxy:** Uses a community-hosted API (`0-500` NAQI sub-indices, where the PM2.5 sub-index contributes to overall NAQI), not an official Government of India host; distant stations (`> 25 km`) and truncated responses trigger an explicit warning.
- **Model air quality:** Open-Meteo AQI values are gridded model outputs, shown separately from ground proxy readings.
- **WorldPop 2025 estimate:** Cached for the default `330°` wind at `6.5 km/h` (`43.09 km²` SSE polygon) and not dynamically re-queried when direction or wind speed changes. Unavailable (HTTP 404) for Jakhal — zero fake population numbers fabricated.
- **Non-Dhanbad clusters:** Refresh fetches live wind, model AQI, and nearest CPCB station for the selected cluster's coordinates; OSM facilities, OSRM routes, and WorldPop stay labeled as active city reference snapshots.
- **No invented headcounts:** Only real OSM facility names, types, distances, and ETAs are shown; zero estimated student or patient counts are fabricated.
- **Blocked feed:** ISRO MOSDAC INSAT Fire/MIR timed out during capture and is marked `BLOCKED` with no placeholder detections.

## Team

**Team You No Nothing**

- Nallakula Teja Sri Karthik
- Patnala Asritha Satya
- Kondepudi Jyotshna
- Vadagana Sai Sushanth
- Yelisetti Pragnya

## License

Copyright (c) 2027 Team You No Nothing. All rights reserved. Copying, modification, redistribution, or reuse is restricted without prior permission, except by members of Team You No Nothing.
