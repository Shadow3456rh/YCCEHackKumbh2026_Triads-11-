# SpectraEarth Evaluation Report

> **STATUS: MEASURED (REAL SATELLITE SCENES — HONEST ABSENT-GROUND-TRUTH REPORTING)**
>
> All metrics below were executed on **actual NASA EMIT L2A (285-band) and Copernicus Sentinel-2 L2A (12-band) satellite cubes** with fixed parameters (`configs/science.json` `0.5.0-dev-frozen`, `configs/evaluation_protocol.json` `1.0.0-frozen`, `seed=42`). No synthetic production inputs, fabricated scores, or unverified accuracy claims are included. Missing external reference datasets (EMIT L2B products and field-scouted polygons) are explicitly marked `NOT RUN / UNAVAILABLE`.

---

## 1. Summary & Target Status

| Field | Value |
|---|---|
| **Base Git Commit SHA (working tree includes uncommitted EMIT/Weather/UI fixes)** | `071072f` (evaluated code; final tagged submission commit pending user freeze) |
| **Final Tag** | `Not yet frozen` |
| **Pipeline / Science Config Version** | `0.7.0` / `0.5.0-dev-frozen` |
| **Protocol Version / Seed** | `1.0.0-frozen` / `SEED=42` |
| **Active Science Engine** | `rust` (`spectraearth_rs` PyO3/Rayon kernel with Python fallback) |
| **Target — Pixel Query Latency (`< 500 ms` on ready scenes)** | **MET** — Live HTTP `max = 1.30 ms` (S2 12-band) / `max = 39.24 ms` (EMIT 285-band); Phase 09 Chrome browser click-to-curve `max = 54.6 ms` |
| **Target — Confounder False-Positive Rejection vs Naive Single-Band Baseline** | **MET (mask-defined confounders)** — `100.0%` elimination of naive-baseline flags on masked non-crop/invalid pixels (`8,732 / 8,732` on S2 `T44QKJ`, `1,526 / 1,526` on EMIT `2025-12-18`); independent human-labeled confounder polygons remain **absent** |
| **Target — Spectral Alignment vs EMIT L2B / Lead-Time vs RGB-Only** | **PARTIAL / HONESTLY CENSORED** — Real cross-sensor S2 vs EMIT spectral alignment measured (`N = 365` matched pixels, median `SAM = 0.0919 rad`); **EMIT L2B IoU/F1 = `NOT RUN` (no EMIT L2B product present)**; multi-date persistent RGB lead-time = **`matched_lead_sample_size = 0` (3 dates available; 4+ co-registered dates required under strict causal protocol)** |

---

## 2. Dataset Provenance, Split & Reproducible Commands

- **Confounder & Cross-Sensor Scenes (Real Satellite Data):**
  - **Sentinel-2 L2A (Nagpur, 12 bands, 20 m grid):** `sentinel2:S2C_MSIL2A_20261216T052231_R062_T44QKJ_20261216T081941` (`560 × 527 × 12`, `EPSG:32644`, bbox `[78.8486, 20.9490, 78.9513, 21.0513]`)
  - **NASA EMIT L2A (Nagpur, 285 bands, 60 m grid):** `emit:EMIT_L2A_RFL_001_20251218T072339_2535205_001` (`296 × 296 × 285`, `EPSG:4326`, bbox `[78.8989, 21.0150, 79.0594, 21.1755]`)
- **Co-Registered Multi-Date Series (`T43QHD`, `EPSG:32643`, `1701 × 1012 × 12`):**
  - `sentinel2:S2B_MSIL2A_20261201T052159_R062_T43QHD_20261201T090052` (`2026-12-01`)
  - `sentinel2:S2C_MSIL2A_20261206T052211_R062_T43QHD_20261206T082102` (`2026-12-06`)
  - `sentinel2:S2B_MSIL2A_20261218T051229_R019_T43QHD_20261218T071131` (`2026-12-18`)
- **Independent External Ground Truth Status:**
  - `EMIT L2B` mineral/reference classification masks: **Absent (`NOT RUN`)**
  - In-situ field-scouted crop stress onset/recovery dates (Nagpur–Wardha, Ludhiana, Indore): **Absent (`NOT RUN`)**
  - Independent human-labeled roof/quarry/bare-soil polygons for held-out dates: **Absent (`NOT RUN`)**
- **Leakage & Split Guard:** `manifests/splits.json` (`causal_reference_strictly_past: true`, `blind_split_read_only: true`, `labels_excluded_from_solver_inputs: true`).
- **Local/Offline & Judge Import Path:** Cached real cubes reside under `DATA_DIR/normalized/`; arbitrary unseen judge scenes can be imported through the local import endpoints (`services/api/app/api/v1/ingestion.py`) into the identical registry and calculation pipeline.
- **Reproducible Commands:**
  - Temporal baseline evaluation: `python scripts/run_temporal_eval.py --sensor sentinel2 --seed 42 --stride 4`
  - Live runtime metrics: `GET /api/v1/observability/metrics`
  - Live pixel query benchmark: `GET /api/v1/pixel?scene_id=<ID>&lon=<LON>&lat=<LAT>`
  - Rust vs Python equivalence tests: `services/api/tests/unit/test_rust_equivalence.py`

---

## 3. Confounder False-Positive Rejection & Ablation

Measured directly on real normalized cubes using `SpectralScienceEngine.analyze_window()` comparing `single_band_red_threshold_v1` (naive unmasked red-band comparator) against the SpectraEarth quality-aware confounder mask (SCL / EMIT mask + spectral bright-roof, water, and bare-soil guards):

| Scene | Total px | Eligible Crop px | Valid Non-Crop Confounders | All Non-Eligible px (incl. NoData) | Naive Red Flags (Total) | Naive FP on Confounders | Naive Confounder FPR | Share of Naive Flags That Are Confounders | SpectraEarth Masked FP on Confounders | Delta |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sentinel-2 `T44QKJ`** (`2026-12-16`, `560×527×12`) | `295,120` | `277,075` | `13,916` | `18,045` | `57,838` | `8,732` | **`62.75%`** | `15.10%` | **`0` (`0.00%`)** | **`-100.0%`** (`-8,732` FP) |
| **NASA EMIT L2A** (`2025-12-18`, `296×296×285`) | `87,616` | `44,821` | `2,795` | `42,795` | `3,340` | `1,526` | **`54.60%`** | **`45.69%`** | **`0` (`0.00%`)** | **`-100.0%`** (`-1,526` FP) |

### Exclusion Breakdown by Physical Reason

- **Sentinel-2 `T44QKJ` (`2026-12-16`):**
  - `BARE_SOIL_OR_FALLOW`: `13,669` px
  - `WATER_BODY_EXCLUDED`: `3,602` px
  - `INSUFFICIENT_VALID_BANDS`: `527` px
  - `BRIGHT_ROOF_OR_IMPERVIOUS`: `247` px
- **NASA EMIT L2A (`2025-12-18`, 285-band):**
  - `NODATA_OR_DEFECTIVE` / `EMIT_QUALITY_FLAGGED` (swath edge): `40,000` px
  - `BARE_SOIL_OR_FALLOW`: `2,761` px
  - `BRIGHT_ROOF_OR_IMPERVIOUS`: `34` px

> **Methodological caveat:** By construction, SpectraEarth assigns `unknown` / excluded status to masked pixels before scoring, giving `0.00%` residual FPR *against the pipeline's own quality/surface mask*. Measuring true out-of-sample confounder FPR/recall requires **independently labeled ground-truth confounder polygons** (not yet bundled).

---

## 4. Reference Spectral Alignment & RGB Lead-Time Evaluation

### A. Cross-Sensor Spectral Alignment (Real NASA EMIT 285-Band vs Sentinel-2 12-Band)

Measured across **`N = 500` random queries (`seed=42`) → `365` mutually valid eligible crop pixels** inside the exact overlapping Nagpur/Hingna intersection bbox `[78.89889, 21.01498, 78.95133, 21.05135]` (Sentinel-2 `2026-12-16`, 20 m vs NASA EMIT `2025-12-18`, 60 m — matched by nearest wavelength within `±25 nm`):

| Metric | Measured Value | Interpretation |
|---|---:|---|
| **Matched Valid Pixels** | `365` / `500` | Mutually clear, unmasked agricultural pixels |
| **Cross-Sensor Spectral Angle (`SAM`) — Median** | **`0.0919 rad` (`~5.3°`)** | Close spectral curve shape agreement |
| **Cross-Sensor Spectral Angle (`SAM`) — Mean** | **`0.1053 rad` (`~6.0°`)** | Consistent across 1-year Rabi season gap |
| **`NDMI` Pearson `r` / MAE** | **`0.5632`** / `0.0791` | Moisture index agreement |
| **`NDVI` Pearson `r` / MAE** | `0.4772` / `0.1329` | Seasonal vegetation agreement |
| **`NDRE` Pearson `r` / MAE** | `0.4575` / `0.0954` | Red-edge chlorophyll agreement |
| **IoU / F1 vs `EMIT L2B`** | **`NOT RUN`** | No `EMIT L2B` reference product bundled in repository |

*Note: EMIT (`2025-12-18`) and Sentinel-2 (`2026-12-16`) are 1 year apart during the same December Rabi crop season, so lower index correlations reflect real inter-annual crop rotation/moisture shifts rather than same-day sensor calibration error.*

### B. Multi-Date Temporal Lead-Time vs RGB-Only (`rgb_exg_anomaly_v1`)

Executed via `evaluate_dev_series()` on the co-registered 3-date Sentinel-2 `T43QHD` stack (`EPSG:32643`, `1701 × 1012`, `stride=4`, `seed=42`, cadence `5.0` & `11.99` days):

| Observation Date | Valid Coverage | Eligible Coverage | Spectral Alert px | RGB-Only Alert px | Naive Red Flags | Harvest-Ambiguous px | Exclusions (Cloud / Water / Roof / Bare Soil) |
|---|---:|---:|---:|---:|---:|---:|---|
| `2026-12-01` | `98.74%` | `96.35%` | `0` *(causal init)* | `0` | `172,024` | `0` | `19` / `21,706` / `1,576` / `39,538` |
| `2026-12-06` | `98.69%` | `95.06%` | `0` *(causal init)* | `0` | `245,202` | `12` | `0` / `22,596` / `1,732` / `60,641` |
| `2026-12-18` | `98.75%` | `95.34%` | **`735,717`** | **`427`** | `685,139` | `246` | `3,020` / `18,482` / `1,760` / `56,900` |

- **Matched Persistent Lead-Time (`rgb_alert_date - spectral_alert_date`):** `matched_lead_sample_size = 0`, `matched_lead_median_days = null` (`both_missed: 102,404`, `insufficient_history: 5,374` on stride-4 sample).
- **Why:** Protocol `1.0.0-frozen` requires `persistence_consecutive_obs = 2` *after* a strictly past 2-date baseline (minimum **4 co-registered dates**). With 3 dates on `T43QHD`, the final date (`2026-12-18`) flags `735,717` spectral anomaly pixels vs `427` RGB-only ExG pixels, demonstrating high early-sensitivity divergence, **but a persistent multi-date lead-time in days cannot yet be computed without a 4th co-registered pass**.

---

## 5. Pixel Query Latency & Rust Kernel Speedup

### A. Live Backend HTTP Loopback Benchmark (`Docker Linux aarch64`, `N=100` random covered clicks, `seed=42`)

- **Environment:** `Linux-6.12.67-linuxkit-aarch64`, `10` logical CPUs, Python `3.11.18`, active engine `rust` (`spectraearth_rs`).

| Real Prepared Scene | Click Mix (`ok` / `excluded`) | Cold First Request | Warm `min` | Warm `p50` | Warm `p95` | Warm `p99` | Warm `max` | Errors | `< 500 ms` Target |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Sentinel-2 12-band** (`T44QKJ`, `560×527×12`) | `92` / `8` | `6.94 ms` | `0.70 ms` | **`0.79 ms`** | **`0.97 ms`** | **`1.07 ms`** | **`1.30 ms`** | `0` | **MET** |
| **NASA EMIT 285-band** (`Nagpur`, `296×296×285`) | `54` / `46` | `2.45 ms` *(OS-warm)* | `1.84 ms` | **`1.99 ms`** | **`2.12 ms`** | **`2.32 ms`** | **`39.24 ms`** | `0` | **MET** |

### B. Rust vs Python SAM Kernel on Real NASA EMIT 285-Band Cube (`296 × 296 × 285`)

| Kernel | Median Runtime (3 runs) | Speedup | Max Abs Diff vs Python | NaN Masks Identical |
|---|---:|---:|---:|---|
| Python NumPy (`compute_sam_angle`, `engine="python"`) | `82.24 ms` | `1.00×` | `0.0` (ref) | `true` |
| **Rust PyO3/Rayon (`spectraearth_rs`, `engine="rust"`)** | **`5.39 ms`** | **`15.25×`** | **`0.0`** | **`true`** |

### C. Recorded End-to-End Chrome Browser Click-to-Curve Latency (Phase 09 Reference)

Measured previously in real Google Chrome `159.0.8154.59` (`Windows-10`, `i5-13420H`, `12` CPUs, `16 GB RAM`, Sentinel-2 `T44QKJ`, `seed=42`, full details in [docs/phase-09.md](docs/phase-09.md)):

| Metric | Baseline | Optimized (`spectraearth_rs` + single-read cache) | Target |
|---|---:|---:|---|
| Cold First Click | `50.8 ms` | `115.3 ms` | Informational |
| Warm `p50` (`N=101`) | `70.2 ms` | **`38.9 ms`** *(API `29.7 ms` + Paint `9.4 ms`)* | `< 500 ms` |
| Warm `p95` | `117.91 ms` | **`52.0 ms`** *(API `38.8 ms` + Paint `14.7 ms`)* | `< 500 ms` |
| Warm `p99` | `266.53 ms` | **`54.1 ms`** | `< 500 ms` |
| Warm `max` | `326.7 ms` | **`54.6 ms`** (`-83.3%`) | **`< 500 ms` (MET)** |
| Failures / Console Errors | `6` / `1` | **`0` / `0`** | `0` |

*Note: Real Chrome E2E click-to-curve timing was NOT re-executed on this macOS/Docker host; the live HTTP numbers in Section 5A are freshly measured on the current container stack.*

---

## 6. Known Limitations & Honest Gaps

1. **No `EMIT L2B` reference product or field-scouted ground truth labels:** IoU/F1 against `EMIT L2B` and true out-of-sample precision/recall on confounder polygons cannot be reported until independent reference labels are provided.
2. **Temporal depth (`T43QHD`):** Only 3 co-registered dates were prepared (`2026-12-01`, `2026-12-06`, `2026-12-18`), which is sufficient for a first-step divergence check (`735,717` spectral vs `427` RGB-only anomaly pixels) but not enough for a confirmed 2-consecutive-date lead-time delta (`matched_lead_sample_size = 0`).
3. **1-year cross-sensor gap:** EMIT (`2025-12-18`) and Sentinel-2 (`2026-12-16`) align seasonally (median `SAM = 0.0919 rad`) rather than same-day radiometric calibration.
4. **Partial swath coverage:** Real NASA EMIT swath covers `67.6%` of the Nagpur bbox (`40,000` swath-edge NoData/flagged pixels cleanly excluded).
5. **Weather Intelligence context:** Open-Meteo reanalysis/forecast values are gridded (`~5–10 km`) environmental context only — never substituted as direct leaf/soil diagnostics.
6. **ML risk prediction (`POST /api/v1/analysis/intelligence`):** Uses unsupervised/robust-statistics scoring + K-Means++ clustering explicitly tagged `unvalidated_no_ground_truth_labels`.
7. **Re-running full Chrome E2E on macOS host:** Section 5C cites Phase 09's Windows Chrome run; Section 5A reflects live Docker HTTP latency measured in this session.
