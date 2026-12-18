# Phase 01 — Live Satellite Discovery & Retrieval (`feat: add live Sentinel-2 and EMIT scene discovery`)

## Implemented Scope

- **Provider Abstraction (`services/api/app/providers/base.py`):**
  - Implemented `AcquisitionProvider` (`search`, `get_scene`, `fetch_aoi`), structured `ProviderError` hierarchy (`MissingCredentialsError`, `MissingRequiredBandsError`, `ExpiredTokenError`, `ProviderUnavailableError`), Shapely AOI intersection & coverage percentage (`aoi_coverage_pct`, `fully_covers_aoi`), `sanitize_url()` (strips SAS/auth query strings), and `retry_with_backoff()` with bounded exponential backoff and ephemeral token renewal.
- **Sentinel-2 L2A Provider (`services/api/app/providers/sentinel2.py`):**
  - Queries Planetary Computer STAC (`https://planetarycomputer.microsoft.com/api/stac/v1`, collection `sentinel-2-l2a`) via `pystac-client` with `planetary_computer.sign`.
  - Validates and maps all 13 L2A assets (`B01`–`B09`, `B8A`, `B11`, `B12`, `SCL`; explicitly no `B10`) from catalog metadata, supports date windows, `max_cloud_cover`, and offset `page_token` pagination.
  - Performs bounded HTTP COG range reads (`rasterio` + `pyproj`) into `datasets/raw/sentinel2/<source_item_id>/<aoi_hash>/<band>.tif` and writes sanitized `manifest.json` idempotently.
- **NASA EMIT L2A Provider (`services/api/app/providers/emit.py`):**
  - Uses `earthaccess` + Earthdata credentials from `.env` (never persisted/logged; returns `CREDENTIALS_MISSING` when unset).
  - Inspects handbook collection `C2408750690-LPCLOUD` (`EMITL2ARFL`) transparently, parses real granule footprints, timestamps, and `.nc` links, and supports NetCDF download + header/wavelength/GLT inspection.
- **Registry, Bounded Jobs & API v1 (`registry/store.py`, `jobs/manager.py`, `api/v1/scenes.py`, `api/v1/ingestion.py`, `main.py`):**
  - SQLite WAL registry (`datasets/registry/spectraearth.sqlite`) deduplicating scenes on `(sensor, source_item_id, version)` while preserving existing local artifacts.
  - Bounded `ThreadPoolExecutor(max_workers=2)` job manager deduplicating identical `fetch` jobs and executing `refresh` with `queued`/`running`/`ready`/`error`/`no-new-data` states.
  - Added `POST /api/v1/scenes/search`, `GET /api/v1/scenes`, `GET /api/v1/scenes/{scene_id}`, `POST /api/v1/ingestion/fetch`, `POST /api/v1/ingestion/refresh`, `GET /api/v1/jobs/{job_id}`, and updated `/healthz` + `/readyz`.
- **CLIs:** Added `scripts/fetch_scene.py` and `scripts/refresh_catalog.py`.

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Deterministic unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 17 passed, 0 failed |
| Live provider smoke tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_live_providers.py -v -m live -s` | **PASS** | 2 passed (`test_live_sentinel2_search_and_bounded_cog_crop`, `test_live_emit_india_search_and_stream_metadata`) |
| CLI Sentinel-2 bounded crop | `services/api/.venv/Scripts/python.exe scripts/fetch_scene.py --sensor sentinel2 --bbox 78.90 21.05 78.93 21.08 --start 2025-12-01 --end 2026-01-15 --max-cloud 15` | **PASS** | Fetched 13 cropped bands (`B01`–`B12` + `SCL`) for `S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642` (`EPSG:32644`, `aoi_coverage_pct: 100.0`, `fully_covers_aoi: true`, 0 `sig=` tokens in manifest) |
| CLI EMIT search | `services/api/.venv/Scripts/python.exe scripts/fetch_scene.py --sensor emit --bbox 75.4 30.65 75.8 31.1 --start 2023-01-01 --end 2023-03-01 --search-only` | **PASS** | Returned 3 real Punjab swaths including `EMIT_L2A_RFL_001_20230127T085128_2302706_014` (`cloud_cover_pct: 1.0`) |
| CLI Refresh deduplication (2x) | `services/api/.venv/Scripts/python.exe scripts/refresh_catalog.py --sensor sentinel2 --bbox 78.90 21.05 78.93 21.08 --start 2025-12-01 --end 2026-01-15 --max-cloud 15 --limit 3 --once` (run twice) | **PASS** | Run 1: `state="ready"`, `discovered_count=3`, `new_scenes_count=2`; Run 2: `state="no-new-data"`, `discovered_count=3`, `new_scenes_count=0` |
| Frontend regression | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | Typecheck 0 errors, ESLint 0 errors, Vitest 3/3 passed, `next build` succeeded |

## Verified Real-Data Provenance (India)

Recorded in [`manifests/phase-01-india-scenes.json`](../manifests/phase-01-india-scenes.json):
- **Punjab (Ludhiana / Doaba Agricultural Belt):** `EMIT_L2A_RFL_001_20230127T085128_2302706_014` (`C2408750690-LPCLOUD`, `2023-01-27T08:51:28Z`, `1.0%` cloud cover) overlapping `S2C_MSIL2A_20251227T054241_R005_T43REQ_20251227T092116` (`2025-12-27`, `8.24%` cloud cover).
- **Madhya Pradesh (Indore / Malwa Cropland):** `EMIT_L2A_RFL_001_20230218T085901_2304906_045` (`C2408750690-LPCLOUD`, `2023-02-18T08:59:01Z`, `2.0%` cloud cover) overlapping `S2B_MSIL2A_20251229T053139_R105_T43QFF_20251229T075410` (`2025-12-29`, `0.0%` cloud cover).
- **Maharashtra (Vidarbha):** `EMIT_L2A_RFL_001_20231225T061241_2335904_004` (`C2408750690-LPCLOUD`, `2023-12-25T06:12:41Z`, `46.0%` cloud cover, verified >=285 wavelengths + `glt_x`/`glt_y` via `earthaccess.open` + `h5netcdf`), overlapping `S2C_MSIL2A_20251231T052231_R062_T44QKH_20251231T085810` (`2025-12-31`, `0.0004%` cloud cover), plus Nagpur–Wardha CLI crop `S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642` (`2026-01-15`).

## Limitations & Notes

- **EMIT full granule size:** NASA EMIT L2A `.nc` granules are uncropped ~1–1.8 GB swath files; therefore the automated `@pytest.mark.live` smoke test streamed the remote NetCDF header/band parameters/GLT groups via `earthaccess.open()` + `h5netcdf` rather than writing a full 1.8 GB `.nc` file during pytest, while `EmitProvider.fetch_aoi()` supports full local `.nc` download and metadata inspection.
- **Temporal offset across sensors:** EMIT swath coverage over Indian farmland is historical/episodic (2023–2024 in the searched window) whereas Sentinel-2 L2A provides recent 5-day revisits (2025–2026); both sensors remain strictly separated in registry metadata.

## Acceptance Status

- **Phase 01 Live Satellite Discovery & Retrieval:** **Accepted**. Ready for Phase 02 (`prompts/02-local-dataset.md`).
