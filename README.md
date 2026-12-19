# SpectraEarth — Orbital Planet Health Monitor

**HackKumbh 2026 • SDG-01 (Mission A: Agricultural Stress) | Yeshwantrao Chavan College of Engineering, Nagpur**  
*18–19 December 2026 • Pure Software • Real Satellite Reflectance (NASA EMIT L2A & Sentinel-2 L2A) • `< 500 ms` Pixel Spectral Curve*

| Field | Details |
| :--- | :--- |
| **Category** | Software · Hyperspectral Remote Sensing, Spectral Physics & Geospatial AI |
| **Domain** | Precision Agriculture & Early Crop-Stress Detection |
| **Target Users** | Farmers, agricultural extension officers, and district planners |
| **Relevant SDGs** | SDG 2 (Zero Hunger), SDG 6 (Clean Water & Sanitation), SDG 13 (Climate Action), SDG 15 (Life on Land) |
| **Evaluation Report** | [EVAL_REPORT.md](EVAL_REPORT.md) |

---

## Problem Statement

Three-band RGB imagery misses early physiological crop stress, while naive single-band thresholds trigger heavy false alarms on **bare soil, clouds, shadows, water bodies, and bright roofs**. **SpectraEarth** computes calibrated indices, explainable confounder masking, spectral angle matching, weather context, and multi-date comparisons directly from genuine open satellite cubes — with sub-500 ms pixel inspection.

---

## Key Features

- **Dual Real-Satellite Pipeline (Single Sidebar Switcher):**
  - **Copernicus Sentinel-2 L2A** (`10–20 m`, 12 discrete bands, Planetary Computer public STAC + parallel COG window downloads)
  - **NASA EMIT L2A** (`60 m`, **285 hyperspectral bands** `381–2493 nm`, NASA LP DAAC via `earthaccess` with fast `RFL` + `MASK` streaming that skips unused `RFLUNCERT` files for ~2× faster downloads)
  - Switching satellites in **Satellite Sources** automatically updates all four dashboard pages to match that sensor's real resolution, bands, and metrics.
- **Four Focused Scientific Atlas Pages:**
  1. **Overview (`/`)** — Field health gauge, change vs previous pass, false-alarm protection count, top-2 cluster links, interactive map with numbered stress pins, and quick PDF export.
  2. **Data Explorer (`/explorer`)** — Full-screen map location search & area drawing, cloud-intensity slider, parallel satellite download with live MB/s progress & ETA, **Single / Swipe Compare / Side-by-Side** map modes, **Cloud Mask** and **SLIC Superpixels** toggles, **2–4 pass comparison slots** with centered blurred popup + optional AI summary, and **Weather** card.
  3. **Spectral Microscope (`/microscope`)** — Click any pixel to inspect its calibrated reflectance curve (`285` bands for EMIT, `12` bands for Sentinel-2), Common Crop Health Score (`0–100`), circular indicator rings (`NDVI`, `NDRE`, `NDMI`, `SAM`), plain-language AI-assisted field advice, technical scores, and aligned **Weather** card.
  4. **District Reports (`/reports`)** — Microscope-style Common Crop Health Score & ring cards, area reconciliation, skipped non-crop breakdown, priority zones with `Check Spot` links, **Weather** summary, printable A4 report sheet, and **PDF / CSV / JSON** exports (auto-falling back to the active image footprint for non-overlapping real-time passes).
- **Confounder Rejection & Geospatial Intelligence:**
  - Quality-aware masks reject clouds, shadows, water, bare soil/fallow, bright roofs, invalid wavelengths, and swath-edge NoData while keeping raw observations visible.
  - **Pure-NumPy ML & Clustering:** Robust Mahalanobis + logistic risk scoring and deterministic K-Means++ zones (explicitly labeled `unvalidated_no_ground_truth_labels` where field labels are absent).
  - **SLIC Multi-Spectral Superpixel Segmentation:** Toggleable `Superpixels: On/Off` overlay (original pixel map remains default) to view clean field-level zones.
- **Weather Intelligence (Open-Meteo, Keyless):**
  - Shows exact **selected-date weather** (high/low °C, rainfall, humidity, status pill) from Open-Meteo ERA5 archive or recent weather, plus a clean **Next 5 Days** forecast estimate on **Explorer**, **Microscope**, and **Reports** (with fast in-memory + disk caching).
- **Native Rust Acceleration (`engines/spectral-rs`):**
  - PyO3 + Rayon fused single-pass Spectral Angle Mapper (`spectraearth_rs`) with transparent Python NumPy fallback and verified numerical equivalence (`max_abs_diff = 0.0`).
- **Deterministic Offline Default:**
  - Core science, masks, reports, and PDF/CSV/JSON exports run 100% locally with zero paid APIs. Optional Gemini wording is used only for human-readable advice/comparison summaries grounded in computed metrics (never for detection).

---

## Verified Benchmark Snapshot

From [EVAL_REPORT.md](EVAL_REPORT.md) (`seed=42`, `science_config=0.5.0-dev-frozen`, `protocol=1.0.0-frozen`, active engine `rust`):

| Metric | Measured Result | Notes |
|---|---|---|
| **Sentinel-2 12-band Pixel Latency (HTTP, `N=100`)** | `p50 0.79 ms` · `p95 0.97 ms` · `max 1.30 ms` | `0` errors · `< 500 ms` target **MET** |
| **NASA EMIT 285-band Pixel Latency (HTTP, `N=100`)** | `p50 1.99 ms` · `p95 2.12 ms` · `max 39.24 ms` | `0` errors · `< 500 ms` target **MET** |
| **Real Chrome Click-to-Curve (Phase 09, `N=101`)** | `p50 38.9 ms` · `p95 52.0 ms` · `max 54.6 ms` | `0` failures · `< 500 ms` target **MET** |
| **Rust vs Python SAM (`296×296×285` Real EMIT Cube)** | **`5.39 ms` vs `82.24 ms` (`15.25×` faster)** | `max_abs_diff = 0.0`, identical NaN masks |
| **Confounder Rejection (S2 `T44QKJ` / EMIT `2025-12-18`)** | **`0.00%` residual FPR** vs `62.75%` / `54.60%` naive | Eliminates `8,732` (S2) & `1,526` (EMIT) naive FP flags* |
| **Cross-Sensor Alignment (S2 `2026-12-16` vs EMIT `2025-12-18`)** | Median **`SAM = 0.0919 rad` (`~5.3°`)** | `365` matched pixels (1-year Rabi season gap)* |
| **EMIT L2B IoU/F1 & Persistent 4-Date Lead-Time** | `NOT RUN` / `0` matched events | Honestly reported — no EMIT L2B product bundled; 3 dates on `T43QHD` |

\* See [EVAL_REPORT.md](EVAL_REPORT.md) for full provenance, methodology, and absent ground-truth disclosures.

---

## Repository Structure

```text
apps/web/              Next.js 15 + TypeScript + Tailwind CSS frontend (MapLibre GL JS)
services/api/          Python 3.11 + FastAPI backend (providers, geo, science, weather, reports, jobs)
engines/spectral-rs/   Rust PyO3/Rayon SAM acceleration kernel (`spectraearth_rs`)
configs/               Frozen science thresholds & evaluation protocol manifests
manifests/             Source IDs, split manifests, and reproducible evaluation guards
datasets/              Local raw/normalized/cache/SQLite volume (excluded from Git)
scripts/               Dev helpers and temporal evaluation CLI (`run_temporal_eval.py`)
docs/                  Architecture, design system, phase notes, and presentation outline
EVAL_REPORT.md         Measured accuracy, confounder rejection, alignment & latency report
```

---

## Quick Start

### 1. Environment Configuration

Copy `.env.example` to `.env` (never commit real credentials or tokens):

```bash
cp .env.example .env
```

- **Sentinel-2 L2A & Open-Meteo Weather:** work out of the box with no API keys.
- **NASA EMIT L2A live downloads:** set `EARTHDATA_TOKEN` (or `EARTHDATA_USERNAME` / `EARTHDATA_PASSWORD`).
- **Optional AI summary wording:** set `GEMINI_API_KEY` (offline deterministic wording works without it).

### 2. Run with Docker Compose

```bash
docker compose config -q
docker compose up -d --build
```

- **Web UI:** `http://localhost:3000`
- **Backend API & Docs:** `http://localhost:8000/healthz` · `http://localhost:8000/docs`

### 3. Native Development

**macOS (ARM64) & Linux** (Python 3.11+, Node.js 22+, `make`):

```bash
make setup
make lint
make test
make build
make dev
```

**Windows (PowerShell):**

```powershell
.\scripts\dev.ps1 -Task setup
.\scripts\dev.ps1 -Task lint
.\scripts\dev.ps1 -Task test
.\scripts\dev.ps1 -Task build
.\scripts\dev.ps1 -Task dev-api   # terminal 1
.\scripts\dev.ps1 -Task dev-web   # terminal 2
```

---

## Testing & Verification

| Tier | Location / Command |
|---|---|
| **Backend unit tests** | `pytest services/api/tests/unit` (physics, masks, providers, weather, superpixels, Rust equivalence) |
| **Backend real-data integration** | `pytest services/api/tests/integration` (requires local `.nc`/COG scenes) |
| **Frontend unit tests** | `npm --prefix apps/web run test` (`vitest`) |
| **Frontend typecheck / lint / build** | `npm --prefix apps/web run typecheck && npm --prefix apps/web run lint && npm --prefix apps/web run build` |
| **Temporal baseline evaluation** | `python scripts/run_temporal_eval.py --sensor sentinel2 --seed 42 --stride 4` |
| **Runtime metrics** | `GET http://localhost:8000/api/v1/observability/metrics` |

---

## Documentation

- [EVAL_REPORT.md](EVAL_REPORT.md) — Live benchmark metrics, confounder rejection, cross-sensor alignment, and limitations
- [docs/architecture.md](docs/architecture.md) — Service boundaries, scene contracts, and API design
- [docs/design-system.md](docs/design-system.md) — Scientific Atlas UI palette, typography, and layout specs
- [docs/phase-09.md](docs/phase-09.md) — Profiling, Rust kernel migration, and real Chrome benchmark evidence
- [docs/presentation-ppt.md](docs/presentation-ppt.md) — 14-slide HackKumbh 2026 presentation blueprint

---

## Data Attribution & Licensing

- **NASA EMIT L2A Reflectance:** NASA LP DAAC (`C2408750690-LPCLOUD`) via `earthaccess`
- **Copernicus Sentinel-2 L2A:** ESA Copernicus Sentinel data via Microsoft Planetary Computer STAC (`sentinel-2-l2a`)
- **Weather Data:** Open-Meteo ERA5 Reanalysis & Forecast API (`open-meteo.com`, keyless)
- **Bundled Fonts:** Space Grotesk, IBM Plex Mono (`@fontsource`), and Geist Sans (`geist`) — served locally for offline operation
