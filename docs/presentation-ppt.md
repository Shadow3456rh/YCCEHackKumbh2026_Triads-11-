# SpectraEarth — Presentation Deck Blueprint (PPT Markdown Guide)

> **Event:** HackKumbh 2026 · Yeshwantrao Chavan College of Engineering (YCCE), Nagpur (18–19 December 2026)  
> **Track / Problem:** SDG-01 — Orbital Planet Health Monitor · **Mission A:** Agricultural Stress  
> **Team:** Triads-11  
> **How to use:** Each slide below includes **Title & Subtitle**, **Visual / Layout Suggestion**, **On-Slide Content**, and **Speaker Notes** so it can be pasted straight into PowerPoint, Google Slides, Canva, Gamma, or Marp.

---

## Slide 1 — Title Slide

**Title:** SpectraEarth  
**Subtitle:** Orbital Planet Health Monitor — Early Agricultural Stress Detection from Real Satellite Reflectance

**Visual / Layout Suggestion:**
- Full-bleed dark space-navy (`#0B1528`) background with a subtle sky-blue radial glow (`#38BDF8` at low opacity).
- Center-left title block; center-right high-contrast black rounded square logo mark (white planet ring + sky-blue orbital ellipse & core dot) alongside a crisp framed screenshot of the SpectraEarth `Overview` map.

**On-Slide Content:**
- **HackKumbh 2026 · YCCE Nagpur · 18–19 December 2026**
- **Challenge:** SDG-01 (Orbital Planet Health Monitor) — Mission A: Agricultural Stress
- **Team:** Triads-11
- **Core Promise:** Pure software · 100% real `.nc` / COG satellite cubes · `< 500 ms` click-to-curve spectrum (measured **38.9 ms p50 / 54.6 ms max** in Chrome)
- **Live Stack:** Sentinel-2 L2A · NASA EMIT L2A · Landsat 8/9 C2 L2 · Rust PyO3 + Rayon · Next.js 15 + FastAPI

**Speaker Notes:**
- Welcome judges. SpectraEarth turns raw, free, multi-satellite reflectance data into instant, plain-language crop health intelligence that farmers, extension officers, and district planners can act on — before visible yellowing appears in normal photos.

---

## Slide 2 — Problem Statement

**Title:** Why Standard Satellite Photos Miss Early Crop Stress

**Subtitle:** Three critical gaps between raw orbital imagery and field-ready agricultural action

**Visual / Layout Suggestion:**
- Three equal horizontal cards with clean outline icons (`EyeOff`, `CloudAlert`, `Compass`), each showing one core problem.

**On-Slide Content:**
1. **RGB Photos React Too Late**
   - 3-band true-color images (`B04/B03/B02`) only capture visible yellowing or browning *after* stress has already damaged canopy vigor.
   - Early chlorophyll and water loss occur in **Red-Edge (`705–740 nm`)** and **SWIR (`1610 nm`)** wavelengths invisible to the naked eye.
2. **Naive Thresholds False-Alarm Constantly**
   - Single-band red thresholds falsely flag **clouds, cast shadows, bright roofs, roads, open water, and bare/fallow soil** as "stressed crops."
3. **Scientific GIS Tools Are Too Complex & Slow**
   - Heavy NetCDF/COG files, cryptic index names (`NDVI`, `NDRE`, `SAM`), and slow remote reads prevent non-technical users from inspecting fields quickly.

**Speaker Notes:**
- A farmer doesn't just need a pretty map — they need early warning, zero false alarms from roofs or clouds, and clear guidance without needing a remote-sensing degree.

---

## Slide 3 — Our Solution: SpectraEarth

**Title:** Real Satellite Physics, Built for Speed & Clarity

**Subtitle:** One unified pipeline turning raw multi-sensor reflectance cubes into instant field intelligence

**Visual / Layout Suggestion:**
- Split layout: Left side = 5 crisp value-proposition bullets; Right side = side-by-side mini screenshots of **Overview** map and **Spectral Microscope** curve.

**On-Slide Content:**
- **Real Open Data Only:** Reads genuine NASA EMIT L2A NetCDF, Sentinel-2 L2A COGs, and Landsat 8/9 C2 L2 COGs — zero fabricated imagery, zero hardcoded pins, zero paid core dependencies.
- **Unified 0–100 Common Crop Health Score:** Translates multi-band spectral physics into one intuitive score (`Healthy`, `Mild`, `Moderate`, `High Stress`) consistent across satellites.
- **Explainable Cloud & Confounder Masking:** Transparently removes clouds, shadows, water, snow, roofs, and bare soil before scoring — while preserving raw pixels for inspection.
- **Sub-50 ms Spectral Microscope:** Click any pixel on a prepared scene to plot its full calibrated reflectance curve, healthy reference overlay, circular metric rings, and history.
- **ML Risk & Field Clustering + Reports:** Pure-NumPy anomaly & K-Means++ clustering highlights priority scouting zones, with deterministic offline PDF/CSV/JSON exports.

**Speaker Notes:**
- Both **Live Satellite** search and **Local Dataset** import feed the exact same normalization, masking, science, and reporting pipeline — guaranteeing offline resilience and reproducible evaluation.

---

## Slide 4 — Three-Satellite Multi-Sensor Integration

**Title:** Three Complementary Satellites, One Honest Pipeline

**Subtitle:** Each sensor contributes a distinct physical strength — unsupported bands are never invented

**Visual / Layout Suggestion:**
- Clean comparison table with sensor badges at the top of each column; highlight **Honest Limitation** row in muted slate.

**On-Slide Content:**

| Feature | Sentinel-2 L2A | NASA EMIT L2A | Landsat 8/9 C2 L2 |
| :--- | :--- | :--- | :--- |
| **Agency / Source** | ESA Copernicus (Planetary Computer STAC) | NASA JPL / LP DAAC (Earthdata CMR) | USGS / NASA (Planetary Computer STAC) |
| **Spatial Detail** | **10–20 m** (20 m analysis grid) | **60 m** (orthorectified GLT swath) | **30 m** (+ 100 m thermal `ST_B10`) |
| **Spectral Bands** | 12 discrete bands (`443–2190 nm`) | **~285 contiguous bands** (`381–2493 nm`) | 6 reflectance bands (`482–2201 nm`) + `lwir11` |
| **Red-Edge (705 nm)** | Yes (`B05`, `B06`, `B07`) | Yes (`695–715 nm`, `735–755 nm`) | **No** (`NDRE` honestly reported unavailable) |
| **Quality Mask Layer** | `SCL` (nearest-neighbor) | `EMIT_L2A_MASK` + H₂O vapor exclusion | `QA_PIXEL` bitmask |
| **Scale & Offset** | Pre-PB4 `0.0001·DN`; PB4+ `0.0001·DN − 0.1` | Pre-calibrated reflectance (`fill = −9999`) | `0.0000275·DN − 0.2` (thermal K stored) |
| **Typical Revisit** | ~5 days (S2A/B/C) | Irregular ISS orbit passes | ~8 days combined (L8 + L9) |
| **Primary Role** | Weekly field scouting & early leaf stress | Deep hyperspectral diagnosis & matching | Filling cloudy gaps & multi-year history |

**Speaker Notes:**
- Users switch satellites from one centralized Sidebar selector (default: **Sentinel-2 L2A**). Notice our honesty rule: Landsat 8/9 lacks a Red-Edge band, so `NDRE` is marked unavailable rather than synthetically interpolated.

---

## Slide 5 — System Architecture & Data Pipeline

**Title:** End-to-End Architecture

**Subtitle:** Thin API routes, memory-mapped cubes, parallel COG windowing, and optional Rust acceleration

**Visual / Layout Suggestion:**
- Full-width horizontal Mermaid flowchart (clean white canvas, `#2457D6` accent borders).

**On-Slide Content:**

```mermaid
flowchart LR
    UI["Next.js 15 + TypeScript\nMapLibre GL JS + Charts"] --> API["FastAPI + Pydantic v2\nSQLite Scene Registry"]
    API --> PROV["Parallel Providers\nPlanetary Computer STAC\nNASA Earthdata CMR\nLocal Dataset Import"]
    PROV --> NORM["Geo Normalizer\nCRS / Affine / GLT\nScale-Offset & Memmap Cubes"]
    NORM --> SCI["Science Engine\nRust PyO3 + Rayon (SAM)\nNumPy Fallback"]
    SCI --> TILES["WebMercator Tile Server\nrgb / stress / ndvi\nquality / cloud_mask"]
    SCI --> ML["ML & Clustering\nMahalanobis Anomaly\nK-Means++ Field Zones"]
    SCI --> REP["Report Engine\nDeterministic PDF / CSV / JSON"]
    API -. "Optional cached wording\n(never detection)" .-> AI["Gemini Flash Lite\nServer-side API Route"]
```

- **Deployment:** One-command **Docker Compose** (`web` + `api` with healthchecks) plus native macOS, Windows, and Linux dev scripts.
- **No Unnecessary Services:** SQLite registry + local memmap/COG cache + in-process Rust wheel keep latency low and operations simple.

**Speaker Notes:**
- Every satellite mode writes into the exact same normalized cube contract (`reflectance` memmap + `quality` GeoTIFF + metadata JSON). Optional Gemini Flash is strictly server-side, cached, and used *only* to phrase plain-English field advice from already-computed values — never for detection.

---

## Slide 6 — Spectral Physics & Unified 0–100 Crop Health Score

**Title:** Translating Spectral Physics into One Common Score

**Subtitle:** Plain farmer-friendly labels backed by rigorous calibrated equations (`configs/science.json`)

**Visual / Layout Suggestion:**
- Top: concise metrics table; Bottom: horizontal 4-segment severity bar (`#2E7D32`, `#D6A600`, `#DD751E`, `#B83232`).

**On-Slide Content:**

| Plain Name | Index | Formula | Physical Meaning | S2 / EMIT Weight | Landsat Weight |
| :--- | :--- | :--- | :--- | ---: | ---: |
| **Crop Greenness** | `NDVI` | `(NIR − Red) / (NIR + Red)` | Canopy density & green biomass | **25.0%** | **35.7%** |
| **Leaf Health** | `NDRE` | `(NIR − RedEdge) / (NIR + RedEdge)` | Early chlorophyll stress *before* yellowing | **30.0%** | *Unavailable* |
| **Crop Moisture** | `NDMI` | `(NIR − SWIR1) / (NIR + SWIR1)` | Leaf water status & dryness | **25.0%** | **35.7%** |
| **Spectral Match** | `SAM` | `arccos(r · r_ref / ‖r‖‖r_ref‖)` | Shape divergence vs healthy crop curve | **20.0%** | **28.6%** |
| *Supporting:* | `BSI` · `CI_red_edge` · `Red-Edge Slope` | Soil masking & dense-canopy checks | EMIT-only slope + soil guard | — | — |

- **Common Stress Score (`0–100`)** = weighted normalized deficits (`0` = healthy, `100` = severe stress); **Health Score** = `100 − Stress Score`.
- When `NDRE` is missing on Landsat, weights renormalize cleanly over the `0.70` active weight instead of fabricating data.

| Stress Score | Health Score | Status | Farmer Action |
|---:|---:|---|---|
| **0 – 24** | **76 – 100** | Healthy (`#2E7D32`) | Continue normal schedule |
| **25 – 44** | **56 – 75** | Mild Stress (`#D6A600`) | Check soil moisture next visit |
| **45 – 69** | **31 – 55** | Moderate Stress (`#DD751E`) | Walk patch for irrigation / vigor |
| **70 – 100** | **0 – 30** | High Stress (`#B83232`) | Prioritize field inspection soon |

**Speaker Notes:**
- By showing **Crop Greenness, Leaf Health, Crop Moisture, and Spectral Match** with exact technical scores expandable underneath, both a farmer and a remote-sensing judge get what they need on the same screen.

---

## Slide 7 — Explainable Cloud Masking & Confounder Rejection

**Title:** Eliminating False Alarms Before Scoring

**Subtitle:** Every excluded pixel carries an exact reason code and stays inspectable

**Visual / Layout Suggestion:**
- Left: 5-step screening funnel diagram; Right: stacked percentage bar graphic matching the app's **Sky & Cloud Masking** breakdown bar (`Clear`, `Clouds`, `Shadows`, `Soil / Roof / Water`).

**On-Slide Content:**
- **5-Layer Quality & Confounder Screen:**
  1. **Clouds & Cirrus:** Sentinel-2 `SCL 8, 9, 10` · Landsat `QA_PIXEL` bits `1, 2, 3`
  2. **Cloud Shadows & Dark Areas:** `SCL 2, 3` · Landsat `QA_PIXEL` bit `4`
  3. **Open Water & Snow/Ice:** `SCL 6, 11` · Landsat `QA_PIXEL` bits `5, 7`
  4. **Bright Roofs & Impervious Surfaces:** Blue/Red/Visible/SWIR reflectance guard *plus* historical crop persistence check
  5. **Bare Soil / Fallow Land:** `BSI ≥ 0.05` with low `NDVI`/`NDRE` and no prior crop history
- **EMIT Water-Vapor Exclusion:** Drops noisy atmospheric H₂O absorption bands before computing curves or SAM angles.
- **Interactive Map Layer:** Dedicated transparent **`cloud_mask`** tile layer with a live **`Cloud Mask: On/Off`** toggle stacked over any basemap or index view.
- **Honest Coverage Labels:** Distinguishes **Mostly clear sky**, **Light clouds removed**, **Partial cloud mask applied**, **Heavy clouds masked**, and **Partial image coverage** (`≥ 60%` NoData).

**Speaker Notes:**
- Unlike black-box masks, SpectraEarth never deletes rejected pixels — clicking a clouded or rooftop pixel still reveals its raw available measured reflectance alongside the plain-English exclusion reason.

---

## Slide 8 — Scene-Adaptive ML Risk Prediction & Field Clustering

**Title:** Pure-NumPy ML Risk Forecast & Field Zone Clustering

**Subtitle:** Fast, deterministic, dependency-free intelligence — with honest provisional disclosure

**Visual / Layout Suggestion:**
- 3-step horizontal flow (`Healthy Reference Core` → `Mahalanobis + Logistic Risk` → `Spatial-Spectral K-Means++ Zones`) above a small preview of the **Cloud Mask & Smart Field Forecast** card.

**On-Slide Content:**
- **Engine:** `services/api/app/science/ml_model.py` (`POST /api/v1/analysis/intelligence`) — **zero extra ML packages, zero LLM detectors**.
- **How It Works (Strictly on Real Measured Features):**
  1. **Healthy Core Extraction:** Identifies the healthiest eligible quartile inside the scene as the adaptive reference pool.
  2. **Robust Mahalanobis Anomaly Detection:** Regularized covariance distance mapped monotonically to a `0–100` anomaly score.
  3. **Physics-Calibrated Logistic Risk:** Combines standardized feature deficits (`NDVI`, `NDRE` when available, `NDMI`, `SAM`) with base severity and anomaly score into `Low`, `Watch`, `Elevated`, and `Critical` risk areas (in hectares).
  4. **Spatial-Spectral K-Means++ Clustering:** Fixed `seed=42`, automatic `k` selection, gently spatially weighted to group clear crop spots into actionable field zones (`Dryness Patch`, `Low Leaf Vigor`, `Thin Crop Patch`, `High Stress Patch`, `Healthy Crop Zone`).
- **One-Click Triage:** Every detected cluster card reports centroid coordinates, area (ha), health score, dominant stress driver, and an **Inspect Zone** button that jumps straight to `/microscope`.
- **Scientific Honesty:** Explicitly tags outputs `unvalidated_no_ground_truth_labels` until independent field labels are supplied.

**Speaker Notes:**
- We deliberately avoided fake "99% disease accuracy" claims and avoided using an LLM as a detector. Our ML model runs deterministically on real measured spectral arrays in tens to hundreds of milliseconds.

---

## Slide 9 — Performance Engineering & Real Benchmarks

**Title:** Engineered for Instant Field Inspection

**Subtitle:** Verified Phase 09 benchmarks + parallel satellite downloading

**Visual / Layout Suggestion:**
- Left: large KPI callout tile **`38.9 ms` median / `54.6 ms` max** vs `< 500 ms` target bar chart; Right: before/after Rust vs Python benchmark table.

**On-Slide Content:**

### Real Chrome Browser Click-to-Full-Curve (`N=101` warm clicks, `seed=42`)

| Metric | Before Optimization | Optimized | Target |
| :--- | ---: | ---: | :--- |
| Warm `p50` | `70.2 ms` | **`38.9 ms`** | `< 500 ms` |
| Warm `p95` | `117.9 ms` | **`52.0 ms`** | `< 500 ms` |
| Warm `max` | `326.7 ms` | **`54.6 ms` (-83.3%)** | `< 500 ms` (**MET**) |
| Failures / Console Errors | `6` / `1` | **`0` / `0`** | `0` |

### Native Rust Kernel (`engines/spectral-rs`, PyO3 + Rayon) & Backend

| Workload | Python Baseline | Optimized / Rust | Speedup / Note |
| :--- | ---: | ---: | :--- |
| Sentinel-2 SAM `(168×158×12)` | `11.06 ms` | **`1.13 ms`** | **~9.8× faster** (`rust_extension_loaded=true`) |
| EMIT-Scale SAM `(256×256×285)` | `536.78 ms` | **`18.72 ms`** | **~28.7× faster** (GIL released, bounded Rayon) |
| Live `POST /api/v1/analysis/intelligence` | — | **`17–541 ms`** | Across real 3k–1.15M pixel S2 scenes |
| Satellite COG Band Downloads | Sequential (1 thread) | **6-thread parallel** | HTTP multiplexing, keep-alive, 64 MB VSI cache + live per-band ETA |

*(Benchmark hardware from `docs/phase-09.md`: Intel Core i5-13420H, 12 logical CPUs, 16 GB RAM, Python 3.11.9, Rust 1.92.0, Chrome 159. Real-scene S2 browser clicks; EMIT-scale SAM measured on matching in-memory shape.)*

**Speaker Notes:**
- We profiled first and only moved the true bottleneck — 3D Spectral Angle Mapper array allocations — into a bounded-thread Rust PyO3 extension with exact NumPy equivalence tests (`atol=1e-5`). On top of that, 6-thread parallel COG range reads dramatically speed up live downloads.

---

## Slide 10 — Farmer-Friendly Scientific Atlas UI/UX

**Title:** Four Clean Pages, Zero Clutter

**Subtitle:** Sky & Space Blue aesthetic with soft curved surfaces, plain language, and smooth motion

**Visual / Layout Suggestion:**
- 2×2 grid showcasing screenshots of all 4 routes: **Overview**, **Data Explorer**, **Spectral Microscope**, **District Reports**.

**On-Slide Content:**
1. **Overview (`/`)**
   - Opens directly into the workspace (no login wall or marketing landing page).
   - KPI summary cards, interactive MapLibre map with `Cloud Mask: On/Off`, layer toggles, and **Cloud Mask & Smart Field Forecast** card.
2. **Data Explorer (`/explorer`)**
   - Guided 2-step flow: **Step 1 Plot Area on Map** (search village/city, GPS, click box, or Draw Box) → **Step 2 Find & Open Image**.
   - Gradient **Cloud Intensity** progress slider (`0–100%`), fast parallel download progress/ETA, and aligned **Single / Swipe Compare (on-line draggable handle) / Side-by-Side** map modes.
   - Auto-opens directly in **Spectral Microscope** when ready if coordinates are plotted.
3. **Spectral Microscope (`/microscope`)**
   - 2-stage animated layout: full-width map → compact locked map preview with scrollable metrics beside it.
   - **Common Crop Health Score** + **Plant Light Curve** side-by-side, circular progress rings, **All Technical Scores** (expandable formulas), **Change Over Time**, and plain-English **Quick Field Advice** (cached Gemini Flash + deterministic offline fallback).
4. **District Reports (`/reports`)**
   - Reconciled hectare accounting (no double-counting), severity distribution, confounder exclusion breakdown, ML field clusters, and **PDF / CSV / JSON** exports.

- **Centralized Controls:** Collapsible dark-navy sidebar with subtle frosted sliding active pill and one centralized **Satellite Sources** switcher (`Sentinel-2` default, `NASA EMIT`, `Landsat 8/9`).

**Speaker Notes:**
- Every screen removes heavy jargon, keeping exact scientific numbers accessible on demand while prioritizing human-readable status, smooth animations, and accessible contrast.

---

## Slide 11 — 3-Minute Live Demo Script

**Title:** Live Demo Walkthrough

**Subtitle:** Step-by-step path from map selection to downloadable district report

**Visual / Layout Suggestion:**
- Horizontal 5-step timeline numbered `01` → `05` with time stamps (`0:00`, `0:35`, `1:15`, `2:00`, `2:35`).

**On-Slide Content:**
1. **0:00 — Overview & Satellite Switch (`/`):** Show real indexed Sentinel-2 scenes, explain the 4 plain-language KPIs, toggle **Cloud Mask: On/Off**, and switch satellites from the left sidebar (`Landsat 8/9` honest no-Red-Edge note).
2. **0:35 — Data Explorer (`/explorer`):** Search or click any Indian agricultural area, move the **Cloud Intensity** slider, click **Search Online**, and show live parallel download progress & ETA.
3. **1:15 — Compare Modes:** Toggle **Swipe Compare** and drag the on-line handle between **Real Photo** and **Crop Health**, then switch to aligned **Side-by-Side** view.
4. **2:00 — Spectral Microscope (`/microscope`):** Auto-opened on the selected coordinates — click multiple spots to demonstrate instant **`< 55 ms`** reflectance curves, circular metric rings, excluded cloud/roof transparency, and **Quick Field Advice**.
5. **2:35 — ML Clusters & District Report (`/reports`):** Highlight **Detected Field Zones** from K-Means++, jump back via **Inspect Zone**, and export a deterministic **PDF** brief.

**Speaker Notes:**
- Keep a prepared local Sentinel-2 scene ready as an authentic offline backup in case venue Wi-Fi fluctuates — it runs the exact same code path with genuine observation dates.

---

## Slide 12 — Complete Tech Stack & Verification

**Title:** Built for Reliability, Reproducibility & Speed

**Subtitle:** Open-source stack with zero paid core dependencies and automated multi-tier checks

**Visual / Layout Suggestion:**
- Two-column layout: Left = grouped Tech Stack table; Right = Verification Checkmarks badge grid.

**On-Slide Content:**

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 15, React, TypeScript, Tailwind CSS, MapLibre GL JS, Lucide Icons, offline bundled fonts (`Space Grotesk`, `Geist Sans`, `IBM Plex Mono`) |
| **Backend API** | Python 3.11, FastAPI, Pydantic v2, Uvicorn, SQLite Registry |
| **Geospatial & Science** | `rasterio` / GDAL, `xarray` / `rioxarray`, `NumPy`, `pyproj`, `shapely`, `morecantile`, `earthaccess`, `pystac-client`, `planetary-computer` |
| **Acceleration** | Optional native **Rust PyO3 + Rayon** kernel (`engines/spectral-rs`) + `maturin` wheel with automatic Python fallback |
| **Reports & Optional AI** | `ReportLab` (PDF), CSV/JSON exporters, optional cached server-side `Gemini Flash Lite` wording helper |
| **Deployment** | Docker Compose (`web` + `api` healthchecks) + native PowerShell / Makefile scripts |

- **Verified Checks (Repo Evidence):**
  - **Rust:** `cargo test` (`2/2`), `cargo clippy -- -D warnings` (`0` warnings), Python↔Rust equivalence (`atol=1e-5`).
  - **Backend:** `pytest` unit (`43 passed` in Phase 09) + real-data integration tests (`2 passed`) + new ML/cloud/parallel-download tests passing (`peak_threads=6`).
  - **Frontend:** `tsc --noEmit` (`0` errors), `eslint` (`0` errors), `vitest` (`4 files / 9 tests passed`), `next build` clean.
  - **Browser E2E:** Chrome Playwright benchmark (`N=101` warm clicks, `0` failures, `max = 54.6 ms`).

**Speaker Notes:**
- Every number on these slides comes straight from recorded logs and live checks inside this repository — nothing is simulated or estimated.

---

## Slide 13 — Social Impact, SDGs & Honest Limitations

**Title:** Impact & Scientific Integrity

**Subtitle:** Empowering precision agriculture responsibly without overclaiming

**Visual / Layout Suggestion:**
- Left: 4 SDG badge tiles (`SDG 2`, `SDG 6`, `SDG 13`, `SDG 15`); Right: muted slate **Honest Limitations** box.

**On-Slide Content:**

### SDG Alignment
- **SDG 2 — Zero Hunger:** Earlier crop stress triage helps farmers scout affected patches before yield loss compounds.
- **SDG 6 — Clean Water:** `NDMI` moisture signals highlight dryness zones so irrigation checks can be targeted.
- **SDG 13 — Climate Action:** Tracks real orbital indicators over time using open climate-monitoring satellites.
- **SDG 15 — Life on Land:** Separates active vegetation health from fallow soil, urban impervious roofs, and water bodies.

### Honest Limitations (Transparent by Design)
- **Optical Cloud Occlusion:** Dense clouds block optical/SWIR observations — masked pixels are marked `Skipped`, never filled.
- **Provisional Unvalidated Scores:** Both 0–100 health scores and unsupervised ML clusters currently carry `unvalidated_no_ground_truth_labels` status; they do **not** claim exact nutrient concentrations or confirmed diseases.
- **Independent Label Evaluation Pending:** `EVAL_REPORT.md` template awaits independent ground-truth confounder/stress labels before publishing final comparative FPR and RGB lead-time deltas.
- **EMIT Coverage & Credentials:** NASA EMIT swaths are intermittent (ISS orbit) and require free NASA Earthdata credentials for live catalog search.

**Speaker Notes:**
- Judges value honesty: we clearly state what satellite reflectance can and cannot prove. Field scouting and agronomy confirmation always remain essential before applying fertilizer or pesticides.

---

## Slide 14 — Roadmap & Thank You

**Title:** Next Steps & Future Scope

**Subtitle:** Taking SpectraEarth from hackathon prototype to field-validated district tool

**Visual / Layout Suggestion:**
- 4-node horizontal roadmap (`Short-Term` → `Medium-Term` → `Long-Term` → `Field Scale`), compact dark-navy closing banner with Team Triads-11 & YCCE Nagpur.

**On-Slide Content:**
- **1. Independent Ground-Truth Validation:** Partner with agronomy teams to benchmark confounder false-positive reduction vs naive thresholds and quantify spectral lead-time vs RGB (`B04/B03/B02`) in `EVAL_REPORT.md`.
- **2. Thermal Heat-Stress Fusion:** Activate the already-stored Landsat `ST_B10` (`lwir11`, Kelvin) thermal layer alongside `NDMI` for combined heat + moisture stress scoring.
- **3. Multi-Season Temporal Forecasting:** Track same-sensor phenology baselines across multiple cropping seasons to distinguish normal harvest senescence from genuine stress anomalies.
- **4. Mobile Field-Scout Mode & Regional Alerts:** Offline-friendly polygon scouting pins, vernacular language labels (Marathi/Hindi), and automated new-pass notifications.

**Thank You — Questions?**  
*SpectraEarth · Team Triads-11 · HackKumbh 2026 · YCCE Nagpur*

**Speaker Notes:**
- Thank you for your time. We are happy to run a live query on any Indian location, explain the Rust SAM speedup, or walk through our cloud masking and honest ML architecture.

---

## Appendix — PPT Design & Theme Guide (Match the Live App)

Use these exact visual tokens so the slide deck feels cohesive with the live SpectraEarth interface:

| Token | Hex Code | Usage in Slides |
| :--- | :--- | :--- |
| **Space Navy** | `#0B1528` | Title slide background, closing banner, sidebar mockups |
| **Primary Blue** | `#2457D6` | Buttons, headings accents, chart primary bars, flow arrows |
| **Sky Glow** | `#38BDF8` / `#7DD3FC` | Subtle orbital accents on dark slides |
| **Canvas Light** | `#F1F4F8` | Content slide background |
| **Surface White** | `#FFFFFF` | Rounded cards, tables, diagram nodes |
| **Subtle Border** | `#DCE3EB` | Card outlines and table dividers |
| **Primary Text** | `#142033` | Titles and body copy |
| **Severity Healthy** | `#2E7D32` | *Only* for crop health severity visuals |
| **Severity Mild** | `#D6A600` | *Only* for mild stress indicators |
| **Severity Moderate** | `#DD751E` | *Only* for moderate stress indicators |
| **Severity High** | `#B83232` | *Only* for high stress indicators |

- **Recommended Fonts:** **Space Grotesk** (slide titles) · **Geist Sans** / **Inter** (body bullets) · **IBM Plex Mono** (coordinates, formulas, latency numbers, scene IDs).
- **Layout Style:** Generous whitespace, `16–20 px` rounded cards, flat subtle shadows, minimal icons, no distracting gradients or decorative stock art.
- **Recommended Screenshots to Capture from `http://localhost:3000`:**
  1. `/` **Overview** (with **Cloud Mask & Smart Field Forecast** card visible)
  2. `/explorer` **Data Explorer** Step 1 (plotted map box) & Step 2 (**Cloud Intensity** slider + **Swipe Compare** handle mid-drag)
  3. `/microscope` **Spectral Microscope** Stage 2 (locked small map + Common Score + Plant Light Curve + circular metric rings + Quick Field Advice)
  4. `/reports` **District Reports** (area breakdown + priority zones + export buttons)
