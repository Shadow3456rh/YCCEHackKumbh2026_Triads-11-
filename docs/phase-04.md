# Phase 04 — Spectral Analysis & Confounder Rejection (`feat: implement spectral stress indicators and confounder rejection`)

## Implemented Scope

- **Versioned Science Config (`configs/science.json`, `services/api/app/science/config.py`):**
  - Centralized `config_version: "0.4.0-dev-initial"` with zero HTTP/FastAPI coupling and zero LLM usage.
  - Defined Sentinel-2 SCL policy (`excluded_nodata=[0,1]`, `excluded_cloud=[8,9,10]`, `excluded_shadow=[2,3]`, `excluded_water=[6]`, `excluded_snow_ice=[11]`), EMIT water-vapor exclusion windows (`1340–1450 nm`, `1790–1960 nm`, `2450–2550 nm`), documented EMIT bandpass windows (`blue`, `green`, `red`, `red_edge_low`, `red_edge_high`, `nir`, `swir1`, `swir2`) with physical rationale, bright-roof and bare-soil confounder rules with historical crop persistence (`historical_crop_ndvi_min=0.35`), healthy vegetation reference spectra, separate `single_band_red_threshold_v1` baseline (`B04 >= 0.12`), and initial documented severity cutoffs (`<0.25 healthy`, `<0.45 mild`, `<0.70 moderate`, `>=0.70 severe`).
- **Indices, SAM, Masks & Engine (`services/api/app/science/`):**
  - [`indices.py`](../services/api/app/science/indices.py): Vectorized `NDVI`, `NDRE`, `NDMI`, `CI_red_edge`, `BSI`, and EMIT `red_edge_slope` with zero-denominator/NaN safety.
  - [`sam.py`](../services/api/app/science/sam.py): Quality-aware Spectral Angle Mapper (`compute_sam_angle`) over mutually valid finite bands with minimum overlap and zero-norm protection.
  - [`masks.py`](../services/api/app/science/masks.py): Typed `ExclusionBit` bitmask and `REASON_CODES` separating band exclusion (`compute_valid_wavelength_mask`) from pixel exclusion (`compute_confounder_masks`) so stressed vegetation survives when active cropland history or moderate NDVI is present.
  - [`severity.py`](../services/api/app/science/severity.py): Separate naive baseline (`compute_naive_baseline`) and weighted severity classifier (`compute_severity`) returning `unknown` when pixels are excluded or bands are missing.
  - [`engine.py`](../services/api/app/science/engine.py): `SpectralScienceEngine.analyze_array`, `analyze_window`, and `analyze_pixel` preserving raw calibrated spectra even for rejected pixels.

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API & scripts lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Deterministic science + regression unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 32 passed, 0 failed (`test_science_physics.py`: hand-calculated indices & SAM within `1e-6`, H2O band exclusion, zero/NaN edge cases, 9-pixel confounder precedence + stressed crop survival, retained raw spectrum on rejected pixels) |
| Real-scene integration & diagnostic suite | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_local_real_scene.py services/api/tests/integration/test_normalization_real.py services/api/tests/integration/test_science_real_scene.py -v -s` | **PASS** | 4 passed, 0 failed; independent NumPy parity within `1e-5` on 5 real Sentinel-2 pixels + retained raw spectra on excluded pixels |
| Frontend regression | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | 0 TS/ESLint errors, 3/3 Vitest specs passed, `next build` succeeded |

## Real-Scene Diagnostic Observation (`S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642`)

- Extent: `168 × 158 = 26,544` pixels (`20 m`, `EPSG:32644`, acquired `2026-01-15T05:20:49Z`).
- Valid observations: `26,544`; Eligible cropland/land after confounder rejection: `26,252` (`289` `BARE_SOIL_OR_FALLOW`, `3` `BRIGHT_ROOF_OR_IMPERVIOUS`).
- Naive red-band baseline (`B04 >= 0.12`): flagged `1,205` pixels overall, including **`237` false alarms on the `292` excluded bare-soil/roof confounder pixels** (`81.2%` of excluded confounders).
- Improved confounder-filtered engine: **`0` detections on excluded confounders** while preserving raw calibrated spectra for inspection.
- Initial uncalibrated Phase 04 severity counts (pending Phase 05 multi-date historical crop baseline & Phase 10 formal dev/held-out evaluation): `healthy: 3,968`, `mild: 7,456`, `moderate: 10,241`, `severe: 4,587`, `unknown: 292`.

## Limitations & Notes

- Initial severity thresholds and healthy reference values are documented Phase 04 defaults (`0.4.0-dev-initial`) and have not yet been calibrated with multi-date temporal crop baselines (Phase 05) or evaluated against independent labels (Phase 10).
- Single-date bare-soil vs severely stressed crop separation uses `historical_max_ndvi` when supplied; full multi-date temporal persistence computation arrives in Phase 05.

## Acceptance Status

- **Phase 04 Spectral Analysis & Confounder Rejection:** **Accepted**. Ready for Phase 05 (`prompts/05-temporal-analysis.md`).
