# Phase 03 — Normalization & Spatially Correct Cubes (`feat: normalize authentic reflectance cubes and quality layers`)

## Implemented Scope

- **Sensor Metadata & Configuration (`configs/sensors.json`, `services/api/app/config.py`):**
  - Added versioned sensor metadata (`configs/sensors.json`) defining Sentinel-2 L2A band centers (`443`–`2190 nm`), native resolutions (`10 m` / `20 m` / `60 m`), SCL class labels (`0`–`11`), and PB `< 04.00` vs `>= 04.00` calibration rules.
  - Added `max_memory_budget_mb` (`2048 MB`) and `sentinel2_analysis_resolution_m` (`20.0 m`) to `Settings`.
- **Geospatial Calibration, Grid Math & GLT (`services/api/app/geo/`):**
  - [`calibration.py`](../services/api/app/geo/calibration.py): Baseline-aware calibration (`PB >= 04.00` offset `-0.1`, `PB < 04.00` offset `0.0`), guards against double-applying offsets on float32 or already-GDAL-scaled rasters, and separates `NoData` (`NaN`) from valid physical zero (`0.0`).
  - [`grid.py`](../services/api/app/geo/grid.py): Pixel-center `lonlat_to_rowcol` / `rowcol_to_lonlat` round-trips, snapped metric `TargetGrid`, `reproject_array_to_grid` (`Resampling.bilinear` for continuous reflectance; `Resampling.nearest` strictly for categorical `SCL`/masks), and `align_same_sensor_grids`.
  - [`emit_glt.py`](../services/api/app/geo/emit_glt.py): Official 1-based EMIT GLT orthorectification (`glt_x >= 1`, `glt_y >= 1`), invalid/`0`/fill masking (`-9999.0` -> `NaN`), bounded HDF5 AOI slicing, skip-reprojection guard for already-orthorectified inputs, and `(time, y, x, band)` `xarray`/`rioxarray` export.
  - [`normalizer.py`](../services/api/app/geo/normalizer.py): `SceneNormalizer` aligning Sentinel-2 onto a 20 m UTM cube and EMIT onto sensor-specific orthorectified cubes with memory-budget checks before allocation.
- **Bounded Storage, API & CLI (`storage/cube_store.py`, `schemas/cubes.py`, `api/v1/scenes.py`, `scripts/normalize_scene.py`):**
  - `CubeStore` writes `reflectance_bip.mmap` (float32), `quality_mask.tif` (uint8 Band 1 = SCL/EMIT GLT class, Band 2 = valid data flag), and `cube_meta.json` with SHA-256 checksums, bounded LRU read handles (`max_open=4`), `read_raw_spectrum(lon, lat)` (preserving raw calibrated values even on cloud/rejected pixels), and `read_window(...)`.
  - Added `POST /api/v1/scenes/{scene_id:path}/prepare` and CLI `scripts/normalize_scene.py`.

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API & scripts lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Deterministic offline unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 27 passed, 0 failed (calibration PB & real zero, nearest categorical SCL, 1-based GLT + already-ortho skip, coordinate round-trip & OOB, grid overlap, memory budget rejection, mixed-resolution normalization + cloud raw spectrum) |
| Real-data & EMIT integration tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_local_real_scene.py services/api/tests/integration/test_normalization_real.py -v` | **PASS** | 3 passed: real Phase 01 Sentinel-2 crop (`S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642`) normalized to `(168, 158, 12)` `20 m` `EPSG:32644` cube; 5 pixels cross-checked against native `B11.tif` & `SCL.tif`; EMIT 285-band GLT fixture verified end-to-end |
| CLI normalization & RSS check | `services/api/.venv/Scripts/python.exe scripts/normalize_scene.py --scene-id sentinel2:S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642` | **PASS** | Shape `[168, 158, 12]`, `20.0 m` `EPSG:32644`, `elapsed_ms: 284.47`, `rss_mb: 124.93` (well within 2048 MB budget) |
| Frontend regression | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | 0 TS/ESLint errors, 3/3 Vitest specs passed, `next build` succeeded |

## Limitations & Notes

- **Local EMIT `.nc` cube normalization:** Because no full ~1.5 GB EMIT `.nc` granule is stored under `datasets/raw/emit/`, EMIT GLT normalization (`load_and_orthorectify_emit`) was verified on isolated 285-band NetCDF4 fixtures (`test_geo_normalization.py`, `test_normalization_real.py`) matching NASA EMIT's official `sensor_band_parameters` and `location` group structure. Live remote EMIT granule wavelengths & `glt_x`/`glt_y` were verified in Phase 01.
- **Unstaged `.gitignore` edit:** The user's local edit (`prompts/*`) remains preserved untouched in the working tree.

## Acceptance Status

- **Phase 03 Normalization & Spatially Correct Cubes:** **Accepted**. Ready for Phase 04 (`prompts/04-spectral-physics.md`).
