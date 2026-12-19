# SpectraEarth — Presentation Deck Blueprint (PPT Markdown Guide)

> **Event:** HackKumbh 2026 · Yeshwantrao Chavan College of Engineering (YCCE), Nagpur (18–19 December 2026)  
> **Track / Problem:** SDG-01 — Orbital Planet Health Monitor · **Mission A:** Agricultural Stress  
> **Team:** Triads-11  
> **Evidence Source:** All metrics, scene IDs, latencies, and limitations in this deck come verbatim from [EVAL_REPORT.md](../EVAL_REPORT.md) and [docs/phase-09.md](phase-09.md).  
> **How to use:** Paste each slide's **Title & Subtitle**, **On-Slide Content**, and **Speaker Notes** directly into PowerPoint, Google Slides, Canva, Gamma, or Marp.

---

## Slide 1 — Title Slide

**Title:** SpectraEarth  
**Subtitle:** Orbital Planet Health Monitor — Early Agricultural Stress Detection from Real Satellite Reflectance

**Visual / Layout Suggestion:**
- Full-bleed dark space-navy (`#0B1528`) canvas with subtle sky-blue radial glow (`#38BDF8`).
- Left: title + metadata badges; Right: black rounded logo mark (white planet ring + sky-blue orbital ellipse & dot) + crisp screenshot of the redesigned **`Crop Health Overview` (`/`)** dashboard.

**On-Slide Content:**
- **HackKumbh 2026 · YCCE Nagpur · 18–19 December 2026**
- **Challenge:** SDG-01 (Orbital Planet Health Monitor) — Mission A: Agricultural Stress
- **Team:** Triads-11
- **Core Proof Points:**
  - **100% Real Open Cubes:** Sentinel-2 L2A (12 bands) + **NASA EMIT L2A (285 hyperspectral bands)**
  - **Sub-500 ms Latency:** **`0.79 ms` p50 (S2)** / **`1.99 ms` p50 (EMIT)** HTTP · **`54.6 ms` max** in real Chrome
  - **Rust Acceleration:** **`15.25×` faster** SAM on real NASA EMIT `296×296×285` cube (`max_abs_diff = 0.0`)
  - **Confounder Protection:** **`0.00%` residual FPR** vs **`62.75%` (S2)** / **`54.60%` (EMIT)** naive red baseline

**Speaker Notes:**
- Welcome judges. SpectraEarth transforms raw, free satellite reflectance from both Copernicus Sentinel-2 and NASA EMIT into instant, plain-language crop health intelligence — complete with weather context, confounder protection, and downloadable 1-page PDF field briefs.

---

## Slide 2 — Problem Statement

**Title:** Why Standard Satellite Photos Miss Early Crop Stress

**Subtitle:** Three critical gaps between raw orbital imagery and real-world agricultural action

**Visual / Layout Suggestion:**
- Three equal horizontal cards with clean outline icons (`EyeOff`, `CloudAlert`, `Compass`).

**On-Slide Content:**
1. **RGB Photos React Too Late**
   - 3-band true-color images (`B04/B03/B02`) reveal yellowing *after* physiological stress has already impacted yield.
   - Early chlorophyll and water loss appear in **Red-Edge (`705–740 nm`)** and **SWIR (`1610 nm`)** wavelengths invisible to human eyes.
2. **Naive Thresholds False-Alarm Heavily**
   - On real Nagpur satellite scenes, a naive single-band red threshold wrongly flagged **`62.75%`** (S2) and **`54.60%`** (EMIT) of valid non-crop pixels — **`45.69%` of all EMIT naive flags** were bare soil or roofs!
3. **Scientific Tools Are Too Slow & Technical**
   - Multi-gigabyte NetCDF/COG downloads, cryptic jargon (`NDVI`, `NDRE`, `SAM`), and isolated pixels without weather context block farmers and extension officers from taking action.

**Speaker Notes:**
- Judges, these aren't hypothetical numbers — we measured them directly on real Nagpur Sentinel-2 and NASA EMIT imagery. Almost half of naive flags on EMIT came from non-crop surfaces.

---

## Slide 3 — Our Solution: SpectraEarth

**Title:** Real Spectral Physics, Built for Speed, Clarity & Honesty

**Subtitle:** One unified pipeline turning raw multi-sensor reflectance cubes into instant field intelligence

**Visual / Layout Suggestion:**
- Split layout: Left = 5 sharp bullets; Right = mini screenshots of **Crop Health Overview** (`/`) and **Spectral Microscope** (`/microscope`).

**On-Slide Content:**
- **Dual Live + Local Real-Satellite Pipeline:** Genuine **Copernicus Sentinel-2 L2A COGs** (`10–20 m`, 12 bands) and **NASA EMIT L2A NetCDF** (`60 m`, **285 bands** `381–2493 nm`). Zero fabricated imagery or hardcoded pins.
- **Unified 0–100 Common Crop Health Score:** Translates multi-band physics into `Healthy`, `Mild`, `Moderate`, and `High Stress` with plain farmer-friendly language.
- **5-Layer Confounder Masking + SLIC Superpixels:** Removes clouds, shadows, water, roofs, bare soil, and swath edges before scoring; toggleable **Superpixels** groups fragmented pixels into clean field zones.
- **Weather Intelligence (Open-Meteo, Keyless):** Aligns real selected-date temperature/rainfall/humidity + **Next 5 Days** forecast directly to the inspected field and satellite date.
- **Instant Insights & Card-Style PDF Reports:** Sub-50 ms spectral curves, detailed plain-English AI field advice (offline deterministic fallback), **2–4 pass comparison popup**, and **1-page vector card PDF exports**.

**Speaker Notes:**
- Every number is computed live from real satellite reflectance. Optional AI is used *strictly* for friendly report wording based on computed scores — never as a detector.

---

## Slide 4 — Multi-Sensor Satellite Integration

**Title:** Sentinel-2 L2A + NASA EMIT L2A — One Honest Pipeline

**Subtitle:** Centralized sidebar switcher adapts every page to the active satellite's real bands & resolution

**Visual / Layout Suggestion:**
- Side-by-side comparison cards for **Sentinel-2 L2A** and **NASA EMIT L2A** (plus compact note on optional Landsat 8/9 backend support).

**On-Slide Content:**

| Feature | Sentinel-2 L2A *(Default)* | NASA EMIT L2A *(Hyperspectral)* |
| :--- | :--- | :--- |
| **Agency / Source** | ESA Copernicus (Planetary Computer STAC) | NASA JPL / LP DAAC (Earthdata CMR) |
| **Spatial Detail** | **10–20 m** (20 m analysis grid) | **60 m** (orthorectified GLT swath) |
| **Spectral Bands** | 12 discrete bands (`443–2190 nm`) | **285 contiguous bands** (`381–2493 nm`) |
| **Red-Edge (705 nm)** | Yes (`B05`, `B06`, `B07`) | Yes (dense continuous curve) |
| **Quality Mask Layer** | `SCL` (nearest-neighbor) | `EMIT_L2A_MASK` + H₂O vapor exclusion |
| **Download Optimization** | **6-thread parallel COG range reads** | **Skips unused `RFLUNCERT` (~1.8 GB, ~2× faster)** + chunked live MB/s progress & HTTP Range resume |
| **Primary Role** | Weekly field scouting (~5-day revisit) | Deep spectral diagnosis & curve matching |
| **Prepared Live Scene** | `T44QKJ` (`560×527×12`, `2026-12-16`) + `T43QHD` 3-date series | `EMIT_L2A_RFL_001_20251218T072339_2535205_001` (`296×296×285`, Nagpur/Hingna) |

- **Bug Fix Highlight:** NASA LP DAAC URLs embed `EMIT_L2A_RFL_001_...` in the parent folder name; we switched asset classification strictly to the **filename** so `MASK` is never misread as `RFL`.
- *Note: `Landsat 8/9 C2 L2` remains supported in the backend (`NDRE` honestly marked unavailable) while the UI switcher spotlights the 2 primary sensors.*

**Speaker Notes:**
- Switching from Sentinel-2 to NASA EMIT in the sidebar immediately reloads the active satellite's newest prepared image and switches the Spectral Microscope plot from 12 discrete points to a dense 285-band curve.

---

## Slide 5 — System Architecture & Data Pipeline

**Title:** End-to-End Architecture

**Subtitle:** Thin API routes, memory-mapped cubes, parallel streaming, Open-Meteo weather, and native Rust

**Visual / Layout Suggestion:**
- Full-width horizontal Mermaid flowchart (`#2457D6` accent borders on clean white canvas).

**On-Slide Content:**

```mermaid
flowchart LR
    UI["Next.js 15 + TypeScript\nMapLibre GL JS + SVG Charts"] --> API["FastAPI + Pydantic v2\nSQLite Scene Registry"]
    API --> PROV["Parallel Providers\nPlanetary Computer STAC\nNASA Earthdata CMR (RFL+MASK)\nLocal Import"]
    API --> WX["Weather Service\nOpen-Meteo ERA5 + 5-Day\nDisk + RAM Cache (0.02 ms hit)"]
    PROV --> NORM["Geo Normalizer\nCRS / Affine / GLT\nMemmap Cubes"]
    NORM --> SCI["Science Engine\nRust PyO3 + Rayon (SAM)\nNumPy Fallback"]
    SCI --> TILES["Tile Server\nrgb / stress / ndvi / quality\ncloud_mask + SLIC Superpixels"]
    SCI --> ML["ML & Clustering\nRobust Mahalanobis + Logistic\nK-Means++ Field Zones"]
    SCI --> REP["ReportLab PDF Engine\n1-Page Vector Card Brief\nCSV / JSON Exports"]
    API -. "Optional cached wording\n(never detection)" .-> AI["Gemini Flash Lite\nDetailed Plain-English Advice"]
```

- **Deployment:** One-command **Docker Compose** (`web` + `api` healthchecks) plus native macOS (ARM64), Linux, and Windows PowerShell paths.

**Speaker Notes:**
- Notice every heavy piece stays cleanly inside Python + one surgical Rust wheel — zero extra microservices, zero Kafka/Redis bloat, and full offline fallback.

---

## Slide 6 — Spectral Physics & Unified 0–100 Crop Health Score

**Title:** Translating Spectral Physics into One Common Score

**Subtitle:** Farmer-friendly labels backed by frozen calibrated equations (`configs/science.json` `0.5.0-dev-frozen`)

**Visual / Layout Suggestion:**
- Top: concise formula/weight table; Bottom: horizontal 4-segment severity bar (`#2E7D32`, `#D6A600`, `#DD751E`, `#B83232`).

**On-Slide Content:**

| Plain Name | Index | Formula | Physical Signal | S2 / EMIT Weight |
| :--- | :--- | :--- | :--- | ---: |
| **Crop Greenness** | `NDVI` | `(NIR − Red) / (NIR + Red)` | Canopy density & biomass | **25.0%** |
| **Leaf Health** | `NDRE` | `(NIR − RedEdge) / (NIR + RedEdge)` | Early chlorophyll loss *before* yellowing | **30.0%** |
| **Crop Moisture** | `NDMI` | `(NIR − SWIR1) / (NIR + SWIR1)` | Leaf water status & dryness | **25.0%** |
| **Spectral Match** | `SAM` | `arccos(r · r_ref / ‖r‖‖r_ref‖)` | Curve shape divergence vs healthy crop | **20.0%** |

- **Common Stress Score (`0–100`)** = weighted normalized deficits; **Common Health Score** = `100 − Stress Score`.

| Stress Score | Health Score | Status | Recommended Action |
|---:|---:|---|---|
| **0 – 24** | **76 – 100** | Healthy (`#2E7D32`) | Regular watering & weekly monitoring |
| **25 – 44** | **56 – 75** | Mild Stress (`#D6A600`) | Check soil moisture at 10–15 cm |
| **45 – 69** | **31 – 55** | Moderate Stress (`#DD751E`) | Inspect irrigation, roots & leaf vigor |
| **70 – 100** | **0 – 30** | High Stress (`#B83232`) | Prioritize immediate field walk |

**Speaker Notes:**
- By putting plain labels front-and-center and keeping exact formulas in an expandable panel, both farmers and remote-sensing experts trust the score.

---

## Slide 7 — Proven Confounder Rejection & Ablation (Real Data)

**Title:** Eliminating False Alarms Before Scoring

**Subtitle:** Measured directly on real Nagpur Sentinel-2 and NASA EMIT cubes (`EVAL_REPORT.md`)

**Visual / Layout Suggestion:**
- Left: side-by-side comparison bar chart (**Naive Red Baseline FPR** vs **SpectraEarth Masked FPR**); Right: exact exclusion breakdown chips.

**On-Slide Content:**

| Real Prepared Scene | Total px | Valid Non-Crop Confounders | Naive Red Baseline FP | Naive Confounder FPR | Share of Naive Flags That Are Confounders | SpectraEarth Masked FP | Delta |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Sentinel-2 `T44QKJ`** (`2026-12-16`, 12-band) | `295,120` | `13,916` | `8,732` | **`62.75%`** | `15.10%` | **`0` (`0.00%`)** | **`−100.0%`** |
| **NASA EMIT L2A** (`2025-12-18`, **285-band**) | `87,616` | `2,795` | `1,526` | **`54.60%`** | **`45.69%`** | **`0` (`0.00%`)** | **`−100.0%`** |

### Physical Exclusion Reasons Logged Per Pixel
- **Sentinel-2 `T44QKJ`:** Bare soil/fallow **`13,669`** · Water **`3,602`** · Insufficient bands **`527`** · Bright roofs **`247`**
- **NASA EMIT `2025-12-18`:** Swath-edge NoData/EMIT flag **`40,000`** · Bare soil/fallow **`2,761`** · Bright roofs **`34`**
- **Transparent by Design:** Excluded pixels remain clickable so raw measured reflectance + plain-English reason are always visible. *(Note: True out-of-sample precision/recall awaits independently labeled ground-truth polygons.)*

**Speaker Notes:**
- On NASA EMIT, nearly half (45.7%) of all pixels flagged by a naive red threshold were bare soil or impervious roofs. Quality-aware masking stops those false alarms before scoring even starts.

---

## Slide 8 — Cross-Sensor Alignment, Early Detection & Smart Zones

**Title:** Real Spectral Alignment, Temporal Sensitivity & Unsupervised ML

**Subtitle:** Connecting multi-band evidence, SLIC superpixels, and Open-Meteo weather context

**Visual / Layout Suggestion:**
- 3 crisp horizontal pillars: **Cross-Sensor Alignment**, **Multi-Date Divergence**, **Pure-NumPy ML + Superpixels**.

**On-Slide Content:**
1. **Real Cross-Sensor Alignment (`N = 365` matched pixels in Nagpur overlap)**
   - Sentinel-2 `2026-12-16` (12 bands, 20 m) vs **NASA EMIT `2025-12-18` (285 bands, 60 m)**
   - **Median `SAM` = `0.0919 rad` (`~5.3°`)** · Mean `0.1053 rad` (`~6.0°`)
   - **`NDMI` Pearson `r = 0.5632`** (MAE `0.0791`) · `NDVI r = 0.4772` · `NDRE r = 0.4575` *(1-year Rabi season gap)*
2. **Real 3-Date Spectral vs RGB Divergence (`T43QHD`, `1701×1012`)**
   - Strictly causal baseline (`2026-12-01` & `2026-12-06`) → target (`2026-12-18`)
   - **SpectraEarth Spectral Alerts:** **`735,717` px** vs **RGB-Only ExG Baseline:** **`427` px**
   - `246` harvest-ambiguous pixels separated cleanly *(persistent 2-obs lead-time needs 4+ dates)*
3. **Pure-NumPy ML, K-Means++ & SLIC Superpixels**
   - **Robust Mahalanobis + Logistic Risk** (`Low / Watch / Elevated / High`) + deterministic K-Means++ (`seed=42`)
   - Toggleable **SLIC Multi-Spectral Superpixels** (`Superpixels: On/Off`) turns noisy pixels into clean field zones
   - Tagged honestly: `unvalidated_no_ground_truth_labels`

**Speaker Notes:**
- Even across a 1-year gap in the same Rabi season, Sentinel-2 and NASA EMIT agree to within ~5.3° median spectral angle. And on our 3-date T43QHD stack, multi-band spectral anomaly detection picks up massive early shifts invisible to the RGB-only baseline.

---

## Slide 9 — Performance Engineering & Live Verified Benchmarks

**Title:** Instant Hyperspectral Inspection (`< 500 ms` Target Shattered)

**Subtitle:** Real Docker HTTP benchmarks (`Linux aarch64`, `seed=42`) + Rust PyO3 kernel + Phase 09 Chrome E2E

**Visual / Layout Suggestion:**
- Top: 3 bold KPI callout cards (**`0.79 ms`**, **`1.99 ms`**, **`15.25×`**); Bottom: clean benchmark table.

**On-Slide Content:**

### Live Pixel Query Latency (`N = 100` random covered clicks, `0` errors, `seed=42`)

| Real Prepared Scene | Cold | Warm `p50` | Warm `p95` | Warm `max` | `< 500 ms` Target |
| :--- | ---: | ---: | ---: | ---: | :--- |
| **Sentinel-2 12-band** (`T44QKJ`, `560×527×12`) | `6.94 ms` | **`0.79 ms`** | **`0.97 ms`** | **`1.30 ms`** | **MET (`385×` headroom)** |
| **NASA EMIT 285-band** (`Nagpur`, `296×296×285`) | `2.45 ms` | **`1.99 ms`** | **`2.12 ms`** | **`39.24 ms`** | **MET (`12.7×` headroom)** |
| **Real Chrome Click-to-Curve** *(Phase 09, `N=101`)* | `115.3 ms` | **`38.9 ms`** | **`52.0 ms`** | **`54.6 ms`** | **MET (`-83.3%` vs baseline)** |

### Compute, Weather & Download Optimizations

| Optimization | Baseline | Optimized | Gain / Result |
| :--- | ---: | ---: | :--- |
| **Rust SAM on Real EMIT `296×296×285` Cube** | `82.24 ms` (NumPy) | **`5.39 ms` (Rust)** | **`15.25×` faster**, `max_abs_diff = 0.0` |
| **Open-Meteo Weather Cache Hit** | `900–1286 ms` cold | **`0.02–0.07 ms`** | Instant repeat inspection |
| **NASA EMIT NetCDF Download** | ~3.6 GB (`RFL`+`RFLUNCERT`+`MASK`) | **~1.8 GB (`RFL`+`MASK`)** | **~2× faster** + live MB/s progress |
| **Sentinel-2 COG Band Reads** | Sequential | **6-thread parallel** | Multiplexed HTTP range reads |
| **Card-Style 1-Page PDF Export** | Plain grey tables | **Vector ReportLab cards** | `10.5 KB` single crisp A4 page |

**Speaker Notes:**
- Profiling showed SAM was the hot path on 285-band cubes, so we moved *only* that kernel into Rust with PyO3 + Rayon and kept full NumPy equivalence (`0.0` max abs diff on real EMIT data).

---

## Slide 10 — Four-Page Scientific Atlas UI/UX

**Title:** Designed for Farmers, Extension Officers & Judges

**Subtitle:** Clean Scientific Atlas palette (`#F1F4F8` / `#FFFFFF` / `#2457D6` / `#142033`), zero login wall

**Visual / Layout Suggestion:**
- 2×2 grid of real screenshots from `http://localhost:3000`.

**On-Slide Content:**
1. **Crop Health Overview (`/`)**
   - Compact header (Region, Satellite, Date, **Compare Previous**, **Download Report**).
   - **4 Impact Cards** (`Total Farmland Analysed`, `Healthy %`, `Crops Under Stress`, `Priority Inspection Area`).
   - **70/30** Interactive Crop Health Map + **Donut Distribution** · **Early Stress Detection** (synced RGB vs Stress) · **Crop Health Over Time** multi-date line chart.
   - **40/60** **Analysis Reliability** (segmented mask bar) + **Areas Needing Attention** (`Check on Map` & `Microscope`).
2. **Data Explorer (`/explorer`)**
   - 2-step flow: **Plot Area on Map** → **Search Online** with **Cloud Intensity** slider & live MB/s download bar.
   - **2–4 Pass Comparison Slots** → centered blurred **Comparison Popup** (synced heatmaps + Superpixels + detailed AI summary).
   - **Single / Swipe Compare (on-line handle) / Side-by-Side** + **Cloud Mask** + **Superpixels** + **Weather** card.
3. **Spectral Microscope (`/microscope`)**
   - Full-screen map → locks top-left on click with **Load Speed** badge & **Clear & Select Area**.
   - **Common Crop Health Score** + **Plant Light Curve** (`12` or **`285` bands**), **4 circular rings**, **detailed Quick Field Advice**, **All Technical Scores**, **Weather** card, and **Change Over Time**.
4. **District Reports (`/reports`)**
   - Compact **2-cards-per-row** layout matching Microscope (`Score + 2×2 rings`, `Technical Scores + Weather`, `Health Breakdown + Skipped Areas`, **Cloud Mask donut + Risk bar**).
   - **Print Report** (card-style sheet) + **Export PDF (1-page vector cards) / CSV / JSON** — auto-handles non-overlapping real-time passes.

**Speaker Notes:**
- Every technical formula stays one click away while farmers immediately see clear colors, simple status pills, real weather for that date + next 5 days, and plain-language field checks.

---

## Slide 11 — 3-Minute Live Demo Script

**Title:** Live Demo Walkthrough

**Subtitle:** End-to-end journey on real Nagpur Sentinel-2 and NASA EMIT data

**Visual / Layout Suggestion:**
- Horizontal 5-step timeline (`0:00` → `2:35`).

**On-Slide Content:**
1. **0:00 — Crop Health Overview (`/`):** Walk through the 4 impact cards, 70/30 map + donut, **Early Stress Detection** synced RGB vs Spectral view, **Analysis Reliability** bar, and **Areas Needing Attention**.
2. **0:35 — Switch to NASA EMIT L2A (Sidebar):** Click **NASA EMIT L2A** — entire dashboard switches seamlessly to the real **`296×296×285`** Nagpur/Hingna hyperspectral cube.
3. **1:10 — Spectral Microscope (`/microscope`):** Click a crop pixel to render the **285-band curve** in milliseconds, show circular metric rings, **Weather** (selected date + next 5 days), and detailed **Quick Field Advice**.
4. **1:55 — Data Explorer (`/explorer`):** Toggle **Superpixels: On/Off**, **Cloud Mask: On/Off**, drag the **Swipe Compare** handle, and open the **2–4 Pass Comparison Popup** with AI summary.
5. **2:35 — District Reports (`/reports`):** Showcase the 2-col card layout, click **Print Report**, and download the crisp **1-page vector card PDF**.

**Speaker Notes:**
- Local prepared Sentinel-2 and NASA EMIT cubes are both cached on disk, so the entire demo works reliably even with spotty venue Wi-Fi.

---

## Slide 12 — Tech Stack & Verification Evidence

**Title:** Production-Grade Open-Source Stack

**Subtitle:** Zero paid core dependencies · Verified across unit, integration, live, and build checks

**Visual / Layout Suggestion:**
- Left: grouped Tech Stack table; Right: green checkmark verification summary.

**On-Slide Content:**

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 15, React 19, TypeScript, Tailwind CSS, MapLibre GL JS, Lucide Icons, offline bundled fonts (`Space Grotesk`, `Geist Sans`, `IBM Plex Mono`) |
| **Backend API** | Python 3.11, FastAPI, Pydantic v2, Uvicorn, SQLite Registry |
| **Geospatial & Science** | `rasterio` / GDAL, `xarray` / `rioxarray`, `NumPy`, `pyproj`, `shapely`, `earthaccess`, `pystac-client`, `planetary-computer`, SLIC Superpixels, Pure-NumPy ML & K-Means++ |
| **Acceleration** | Native **Rust PyO3 + Rayon** kernel (`engines/spectral-rs`, `spectraearth_rs`) with Python fallback |
| **Weather, Reports & AI** | **Open-Meteo** (ERA5 + 5-day forecast, keyless), **ReportLab** vector card PDF, CSV/JSON, optional cached server-side **Gemini Flash Lite** wording |
| **Deployment** | Docker Compose (`web` + `api` healthy) + macOS/Linux/Windows native scripts |

- **Verified Checks (This Repo):**
  - **Rust:** `cargo test` (`2/2`), `cargo clippy -- -D warnings` (`0` warnings), real EMIT equivalence (`max_abs_diff = 0.0`).
  - **Backend:** Unit tests (physics, weather alignment/caching, EMIT `RFLUNCERT` filtering & filename fix, superpixels, ML/clustering, parallel download `peak_threads=6`) + live Open-Meteo & NASA EMIT smoke checks.
  - **Frontend:** `tsc --noEmit` (`0` errors), `eslint` (`0` errors), `vitest` (`4/4` files, `9/9` tests), `next build` (**`14/14` routes**).
  - **Live HTTP Verification:** `/`, `/explorer`, `/microscope`, `/reports` → `HTTP 200`; real-time PDF export → `HTTP 200` (`10.6 KB`, 1 page); proxied weather → `0.02–0.07 ms` cached.

**Speaker Notes:**
- Every metric, test count, and benchmark is verified straight from repo logs and live container runs.

---

## Slide 13 — Social Impact, SDGs & Honest Limitations

**Title:** Impact & Scientific Integrity

**Subtitle:** Transparent reporting — we never claim what satellite data alone cannot prove

**Visual / Layout Suggestion:**
- Left: 4 SDG badges (`SDG 2`, `SDG 6`, `SDG 13`, `SDG 15`); Right: **Honest Limitations** box matching `EVAL_REPORT.md`.

**On-Slide Content:**

### SDG Alignment
- **SDG 2 — Zero Hunger:** Earlier multi-band triage guides farmers to stressed patches before yield drops.
- **SDG 6 — Clean Water:** `NDMI` moisture + Open-Meteo rainfall/5-day outlook target irrigation checks.
- **SDG 13 — Climate Action:** Open-data orbital monitoring across seasons with zero paid hardware.
- **SDG 15 — Life on Land:** Cleanly separates active crops from bare soil, urban roofs, clouds, and water.

### Honest Limitations (from `EVAL_REPORT.md`)
- **No `EMIT L2B` or Field-Scouted Ground Truth Bundled:** `EMIT L2B` IoU/F1 = **`NOT RUN`**; confounder FPR is measured against the pipeline's own mask vs naive baseline, not independently labeled polygons.
- **Temporal Depth (`T43QHD`):** 3 co-registered dates prove spectral vs RGB divergence (`735,717` vs `427` px), while persistent 2-obs lead-time days require **4+ co-registered dates**.
- **1-Year Cross-Sensor Gap:** EMIT (`2025-12-18`) vs S2 (`2026-12-16`) compare seasonally in December Rabi (`SAM = 0.0919 rad`), not same-day calibration.
- **Partial Swath & Clouds:** EMIT Nagpur swath covers **`67.6%`** of the box (`40,000` edge/flagged pixels excluded); cloudy pixels remain `Skipped`, never fabricated.
- **Gridded Weather & Unsupervised ML:** Open-Meteo is `~5–10 km` context; ML scores carry `unvalidated_no_ground_truth_labels`.

**Speaker Notes:**
- Scientific integrity is our biggest differentiator. Judges can inspect `EVAL_REPORT.md` to reproduce every single number and see every honest caveat.

---

## Slide 14 — Roadmap & Thank You

**Title:** Next Steps & Future Scope

**Subtitle:** From hackathon prototype to field-validated district advisory platform

**Visual / Layout Suggestion:**
- 4-node horizontal roadmap + dark-navy closing banner with Team Triads-11 & YCCE Nagpur.

**On-Slide Content:**
1. **Field-Validated Ground Truth:** Partner with agronomy labs to label confounder polygons, add `EMIT L2B` reference checks, and publish validated RGB lead-time days.
2. **4+ Date Automated Multi-Season Monitoring:** Add scheduled background revisit checks and multi-season phenology baselines to separate normal harvest senescence from true stress.
3. **Thermal Heat-Stress Fusion:** Activate the backend's stored Landsat `ST_B10` (`lwir11`) thermal layer alongside `NDMI` and Open-Meteo weather.
4. **Vernacular Mobile Field-Scout Mode:** Offline Marathi/Hindi voice & card advisories with GPS-pinned scouting feedback to close the validation loop.

**Thank You — Questions?**  
*SpectraEarth · Team Triads-11 · HackKumbh 2026 · YCCE Nagpur*

**Speaker Notes:**
- Happy to run a live query on any Indian coordinate, compare Sentinel-2 vs NASA EMIT 285-band curves, demonstrate the Rust kernel speedup, or export a 1-page PDF report on the spot.

---

## Appendix — Design Tokens & Demo Screenshots

| Token | Hex | Usage |
| :--- | :--- | :--- |
| Space Navy | `#0B1528` | Title slide, closing banner, sidebar |
| Primary Blue | `#2457D6` | Accents, charts, buttons, borders |
| Sky Glow | `#38BDF8` / `#7DD3FC` | Subtle orbital highlights |
| Canvas Light | `#F1F4F8` | Slide background |
| Surface White | `#FFFFFF` | Cards, tables, diagram nodes |
| Subtle Border | `#DCE3EB` | Hairline outlines |
| Primary Text | `#142033` | Titles & body copy |
| Healthy / Mild / Mod / High | `#2E7D32` / `#D6A600` / `#DD751E` / `#B83232` | Environmental crop severity **only** |

- **Fonts:** **Space Grotesk** (headings) · **Geist Sans** (body) · **IBM Plex Mono** (coordinates, scores, latencies, scene IDs).
- **Recommended Live Screenshots (`http://localhost:3000`):**
  1. `/` **Crop Health Overview** (4 impact cards + 70/30 map & donut + Early Stress + Trend + Reliability + Priority Zones)
  2. `/explorer` **Data Explorer** (Cloud Intensity slider + Swipe Compare handle + **2–4 Pass Comparison Popup**)
  3. `/microscope` **Spectral Microscope** (**NASA EMIT 285-band** curve + rings + **detailed Quick Field Advice** + **Weather** card)
  4. `/reports` **District Reports** (compact 2-col cards + **Print Report** preview + downloaded **1-page vector card PDF**)
