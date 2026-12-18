# Phase 08 — District-Level Impact Intelligence & Export (`feat: export district-level agricultural intelligence`)

## Implemented Scope

- **Dependencies & Schemas (`services/api/pyproject.toml`, `app/schemas/reports.py`):**
  - Added `reportlab>=4.2.0,<5.0.0` (runtime) and `pypdf>=5.0.0,<6.0.0` (dev verification).
  - Defined OpenAPI contracts `ReportRequest`, `AreaBreakdown`, `PriorityInspectionZone`, `DateToDateDelta`, `ReportProvenance`, and `DistrictReportResponse`. Enforced explicit `boundary_source` validation whenever `scope_type == "verified_district"`.
- **Deterministic Aggregation & Exporters (`services/api/app/reports/`):**
  - `ReportService` (`aggregator.py`) clips normalized reflectance cubes against AOI/district geometry using `rasterio.features.rasterize(..., all_touched=False)` to avoid double-counting across adjacent polygons, computes WGS84 geodesic region area (`pyproj.Geod`) and projected grid pixel areas, reconciles observed/valid/eligible/excluded/outside-scene hectares, extracts 4-connected spatial priority stress clusters scaled to `0–100`, computes same-sensor multi-date deltas across common valid pixels, generates reproducible `sha256` `report_id` values, and emits offline deterministic guidance and scientific caveats (`generator_mode="deterministic_offline"`).
  - `exporters.py` implements `render_report_pdf` (ReportLab A4 layout using Scientific Atlas palette and tabular monospace numerics), `render_report_csv`, and `render_report_json`.
- **FastAPI Routes & App Wiring (`app/api/v1/reports.py`, `router.py`, `main.py`):**
  - Added `POST /api/v1/reports/generate` and `POST /api/v1/reports/export?format=pdf|csv|json`.
- **Connected Frontend `/reports` UI (`apps/web/src/`):**
  - Added `apps/web/src/lib/api/reports.ts`, updated `DistrictReportsView.tsx` to aggregate reports automatically on scene/scope selection, inspect priority zones directly in Spectral Microscope, and download real PDF, CSV, and JSON briefs; aligned `OverviewDashboard.tsx` severity count keys (`mild`, `moderate`, `severe`).

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| Backend & scripts lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Backend unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | **41 passed**, 0 failed (includes `test_reports_unit.py`: known-size 8×8 area reconciliation, non-double-counting west/east clip, partial outside-scene extent, empty `NO_PIXEL_OVERLAP`, `verified_district` guard, dynamic cluster extraction, and `pypdf` PDF/CSV/JSON content extraction) |
| Real-scene integration tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_reports_real_scene.py services/api/tests/integration/test_runtime_api_real.py -v` | **PASS** | **2 passed**, 0 failed on Nagpur–Wardha Sentinel-2 (`2026-01-15` vs `2026-01-12` baseline): verified exact parity against `/api/v1/analysis/summary` (`1,050.08 ha` eligible / `26,544` pixels, reconciliation `PASS`), ReportLab PDF text extraction via `pypdf`, CSV, JSON, and scientific caveats |
| Frontend checks & build | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | 0 TypeScript/ESLint errors; **4 Vitest files / 9 tests passed** (includes `tests/reports.test.tsx`); `next build` succeeded (`7/7` static routes) |

## Limitations & Notes

- Browser E2E download automation via Playwright remains pending Chromium binary installation on this host (not executed in headless Chromium); CSV/PDF/JSON downloads were verified via React component tests (`tests/reports.test.tsx`) and FastAPI `TestClient` + `pypdf` parsing on real scenes.
- Optional LLM narrative rewriting (`use_llm_wording`) is off by default (`deterministic_offline` only) so full reporting works offline without external LLM API keys.

## Acceptance Status

- **Phase 08 District-Level Impact Intelligence & Export:** **Accepted**. Ready for Phase 09 (`prompts/09-performance-rust.md`).
