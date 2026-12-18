# Phase 02 — Local Dataset Mode & Unified Scene Registry (`feat: support local orbital datasets and provenance`)

## Implemented Scope

- **Configuration & Contracts (`services/api/app/config.py`, `schemas/scenes.py`, `schemas/local_import.py`):**
  - Added `local_import_roots` (`LOCAL_IMPORT_ROOTS`) allowlist configuration and `max_upload_bytes` (100 MB) limit.
  - Extended `AssetReference` (`sha256`, `size_bytes`, `nodata`, `width`, `height`, `crs`) and `SceneRecord` (`is_derived_crop`, `provenance_source`, `scale_offset`) while keeping backwards compatibility with Phase 01 manifests.
  - Added explicit `Sentinel2LocalManifest`, `EmitLocalManifest`, `LocalImportRequest`, and `LocalImportResponse` Pydantic v2 schemas.
- **Local Dataset Provider (`services/api/app/providers/local.py`):**
  - Enforces path allowlisting (`PATH_NOT_ALLOWED`), rejects untrusted URLs/schemes (`UNTRUSTED_URL_REJECTED`), prevents directory traversal (`PATH_ESCAPE_DENIED`), and performs zero network calls.
  - **Sentinel-2 L2A:** Accepts documented `Sentinel2LocalManifest`, local STAC Item GeoJSON features, or Phase 01 canonical `manifest.json`; validates all 13 L2A layers (`B01`–`B12` + `SCL`, rejecting `B10`), verifies raster dimensions, CRS presence/consistency across bands, affine geolocation transforms, WGS84 footprint overlap, acquisition UTC timestamp, and computes SHA-256 checksums while leaving raw files untouched.
  - **NASA EMIT L2A:** Accepts `.nc` files or `EmitLocalManifest`; validates 3D `reflectance`, `sensor_band_parameters/wavelengths`, `location/glt_x` & `glt_y`, WGS84 coordinates, `time_coverage_start`, and companion `*_MASK_*.nc` files with SHA-256 checksums.
  - **Sandboxed Upload Staging:** `save_uploaded_files()` restricts extensions (`.tif`, `.tiff`, `.nc`, `.json`) and byte size under `datasets/raw/uploads/<id>/` before running the identical validation pipeline.
- **Unified Registry & APIs (`registry/store.py`, `api/v1/scenes.py`, `api/v1/ingestion.py`, `main.py`):**
  - Added `acquisition_mode` filter on `GET /api/v1/scenes` and `count_local_ready_scenes()` in `/readyz`.
  - Added `POST /api/v1/ingestion/import` and `POST /api/v1/ingestion/import/upload` returning structured `422` remediation error codes on invalid inputs.
- **CLI & Manifest Schema Examples:**
  - Added [`scripts/import_dataset.py`](../scripts/import_dataset.py) (`import` and `list` subcommands).
  - Added schema-only examples [`manifests/examples/sentinel2-manifest.example.json`](../manifests/examples/sentinel2-manifest.example.json) and [`manifests/examples/emit-manifest.example.json`](../manifests/examples/emit-manifest.example.json).

## Exact Command to Import an Unseen Judge Dataset

Copy or place the dataset directory under an allowlisted path (or pass `--allow-root <folder>`), then run:

```powershell
# Windows PowerShell (from repo root)
.\services\api\.venv\Scripts\python.exe scripts\import_dataset.py import `
  --path "D:\path\to\unseen_judge_scene" `
  --allow-root "D:\path\to"
```

```bash
# macOS / Linux (from repo root)
services/api/.venv/bin/python scripts/import_dataset.py import \
  --path "/path/to/unseen_judge_scene" \
  --allow-root "/path/to"
```

Or via HTTP without app authentication:

```bash
curl -X POST http://127.0.0.1:8000/api/v1/ingestion/import \
  -H "Content-Type: application/json" \
  -d '{"input_path": "raw/my_scene_dir"}'
```

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API & scripts lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Offline deterministic unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 22 passed, 0 failed (covers Sentinel-2 manifest & STAC import, EMIT `.nc` import, missing `SCL`/`glt`/`wavelengths`/`acquired_at`, bad/mismatched CRS, path escape, untrusted URLs, corrupt `.tif`/`.nc`, duplicate idempotency, partial coverage, upload validation, and SQLite restart recovery) |
| Offline real-scene live-vs-local parity test | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_local_real_scene.py -v` | **PASS** | 1 passed with `socket.create_connection` disabled; verified exact metadata (`S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642`, `2026-01-15T05:20:49.024Z`, `EPSG:32644`) and array equality on `B04`, `B08`, `SCL` plus restart recovery |
| CLI real-scene import & list | `services/api/.venv/Scripts/python.exe scripts/import_dataset.py import --path datasets/raw/sentinel2/S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642/3ad21c658e58 --bbox 78.90 21.05 78.93 21.08` & `list --mode local` | **PASS** | Registered canonical local manifest under `datasets/registry/manifests/` with `aoi_coverage_pct: 100.0` |
| Frontend regression | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | 0 TS/ESLint errors, 3/3 Vitest specs passed, production build succeeded |

## Limitations & Notes

- **Local EMIT `.nc` testing:** Because no full ~1.5 GB NASA EMIT `.nc` granule was downloaded locally to `datasets/raw/emit/` in Phase 01, local EMIT `.nc` validation (`_import_emit`) was verified using isolated NetCDF4 fixtures (`tests/unit/test_local_import.py`) with genuine HDF5 group schemas (`sensor_band_parameters/wavelengths`, `location/glt_x`, `location/glt_y`). Live remote EMIT granule streaming was verified in Phase 01.
- **Standalone `.gitignore` edit:** The user's local working-tree edit to `.gitignore` (`prompts/*`) was preserved untouched and unstaged.

## Acceptance Status

- **Phase 02 Local Dataset Mode & Unified Scene Registry:** **Accepted**. Ready for Phase 03 (`prompts/03-normalization.md`).
