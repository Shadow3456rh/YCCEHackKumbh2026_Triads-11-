# Phase 06 — Runtime Spectral Queries & Georeferenced Map Tiles (`feat: serve runtime spectral queries and georeferenced map tiles`)

## Implemented Scope

- **Dependencies & Runtime Schemas (`services/api/pyproject.toml`, `app/schemas/runtime.py`):**
  - Added `morecantile` (`>=6.0.0,<7.0.0`) and `Pillow` (`>=11.0.0,<12.0.0`).
  - Defined OpenAPI schemas `PixelResponse`, `PixelSample`, `PixelIndices`, `PixelSeverity`, `PixelReferenceSpectrum`, `TemporalPixelObservation`, `SceneTileMetadataResponse`, `TileLayerInfo`, `AnalysisSummaryRequest`, and `AnalysisSummaryResponse` (explicit `null` for invalid/excluded values; zero `NaN`/`Infinity`).
- **Runtime Pixel & Summary Service (`services/api/app/storage/runtime_service.py`):**
  - `RuntimeAnalysisService` serves `GET /api/v1/pixel` from bounded `CubeStore` memmap handles without remote reads on ready scenes.
  - Retains full calibrated raw spectra and explicit `rejection_reasons` on excluded pixels (clouds, shadows, water, bright roofs, bare soil), handles outside-scene coordinates honestly (`outside_coverage`), includes healthy vegetation reference spectra, and reads O(1) `(row, col)` slices across co-registered same-sensor normalized scenes for real `temporal_observations`.
  - Computes zonal area totals (`analyzed_area_ha`, `potential_stress_area_ha`, `severe_stress_area_ha`, `usable_coverage_pct`) and explicit denominators for `POST /api/v1/analysis/summary`.
- **Georeferenced Tile Service (`services/api/app/storage/tile_service.py`):**
  - Uses `morecantile` (`WebMercatorQuad` `EPSG:3857`) + `rasterio.warp.reproject` + `Pillow` to serve 256×256 RGBA PNG tiles for `rgb`, `stress`, `quality`, and `ndvi` layers by `scene_id` (no arbitrary file/HTTP path access).
  - Caches derived classification rasters under `datasets/tiles/` and maintains a bounded in-memory LRU tile cache (`max_tiles=256`). Uses exact Scientific Atlas severity colors (`#2E7D32`, `#D6A600`, `#DD751E`, `#B83232`, `#9BA8B7`) exclusively on `stress`, neutral/blue-slate on `quality`/`ndvi`, and transparent PNGs outside scene coverage.
- **Thin API v1 Routes (`app/api/v1/pixels.py`, `tiles.py`, `analysis.py`, `router.py`, `main.py`):**
  - Added `GET /api/v1/pixel`, `GET /api/v1/tiles/{scene_id}/metadata`, `GET /api/v1/tiles/{scene_id}/{layer}/{z}/{x}/{y}.png`, and `POST /api/v1/analysis/summary`.

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API & scripts lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Deterministic unit & API tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 39 passed, 0 failed (includes `test_pixel_tile_api.py`: valid/cloud/OOB/422/404/409/503 pixel states, strict JSON without NaN/Inf, transparent OOB & opaque inside tiles for all 4 layers, summary denominators, OpenAPI route contract, and 32 concurrent pixel requests) |
| Real-scene integration & latency suite | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_local_real_scene.py services/api/tests/integration/test_normalization_real.py services/api/tests/integration/test_science_real_scene.py services/api/tests/integration/test_temporal_real_dev.py services/api/tests/integration/test_runtime_api_real.py -v -s` | **PASS** | 6 passed, 0 failed; verified real 3-date Nagpur–Wardha stack `/pixel` parity vs `CubeStore`, z=13 `rgb`/`stress`/`quality`/`ndvi` tiles, and `/analysis/summary` |
| Frontend regression | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | 0 TS/ESLint errors, 3/3 Vitest specs passed, `next build` succeeded |

## Server-Side `/api/v1/pixel` Latency Measurement (API-Only)

- Scene: `sentinel2:S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642` (including 3-date co-registered `temporal_observations` lookup, `include_history=True`)
- Response size: `3,241 bytes`
- Cold first request: `16.92 ms`
- Warm requests (`N = 50` seeded random coordinates, `seed=42`): `p50 = 10.24 ms`, `p95 = 14.77 ms`, `p99 = 43.93 ms`, `max = 71.60 ms`
- **Note:** This is API-only server timing; end-to-end browser click-to-curve paint latency (`< 500 ms` target) is measured in Phases 07 and 09.

## Limitations & Notes

- Browser click-to-curve render timings and interactive MapLibre/Plotly UI integration are deferred to Phase 07 and Phase 09.
- Real-scene integration checks ran against the 3-date Nagpur–Wardha Sentinel-2 stack; EMIT runtime pixel/tile endpoints follow the identical `CubeStore`/`TileService` path and were unit-tested on EMIT bandpass logic.

## Acceptance Status

- **Phase 06 Runtime Spectral Queries & Georeferenced Map Tiles:** **Accepted**. Ready for Phase 07 (`prompts/07-scientific-atlas-ui.md`).
