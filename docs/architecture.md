# SpectraEarth implementation architecture

This repository contract complements the official SDG-01 sheet and phased implementation prompts. The paths are concrete defaults for new work; adapt existing architecture if it already provides the same contracts, update this document and avoid unnecessary rewrites.

## Runtime

Two acquisition modes → common scene registry → normalization → quality-aware science → map tiling and pixel APIs → Web GIS. Background catalog refresh discovers newly published observations, not live satellite capture. Use real NASA EMIT L2A .nc and Sentinel-2 L2A COG assets; source quality, time, spatial grid and metadata always accompany calculations. The pipeline prepares authentic datasets locally so selected-pixel queries need no remote reads.

## Repository target

```text
SpectraEarth/
├── AGENTS.md
├── .agents/skills/
│   ├── scientific-atlas-ui/SKILL.md
│   ├── orbital-data-integrity/SKILL.md
│   └── phase-verification/SKILL.md
├── apps/web/
│   ├── src/app/
│   │   ├── layout.tsx
│   │   ├── globals.css
│   │   └── (atlas)/
│   │       ├── layout.tsx           # Persistent Atlas shell
│   │       ├── page.tsx             # Overview /
│   │       ├── explorer/page.tsx    # Live + local data workflow
│   │       ├── microscope/page.tsx  # Pixel inspection
│   │       └── reports/page.tsx     # District/farm brief
│   ├── src/components/
│   │   ├── shell/                   # Sidebar, Header, AppShell
│   │   ├── ui/                      # Reusable accessible controls
│   │   ├── maps/                    # MapCanvas, LayerControl, MapLegend, compare
│   │   ├── charts/                  # SpectrumPlot, TemporalChart, SeverityChart
│   │   └── feedback/                # Empty, Loading, Error, NoData
│   ├── src/features/
│   │   ├── overview/
│   │   ├── explorer/
│   │   ├── microscope/
│   │   └── reports/
│   ├── src/lib/
│   │   ├── api/                     # Typed client, errors, response guards
│   │   ├── state/                   # Region, mode, scene, date, selection
│   │   └── performance/             # Browser click/render measurements
│   ├── public/fonts/                # Local licensed font assets
│   ├── tests/                       # Components/units
│   └── e2e/                         # Playwright
├── services/api/
│   ├── app/
│   │   ├── main.py                  # Application factory and routes
│   │   ├── config.py
│   │   ├── schemas/                 # Pydantic request/response contracts
│   │   ├── api/v1/
│   │   │   ├── scenes.py
│   │   │   ├── ingestion.py
│   │   │   ├── pixels.py
│   │   │   ├── tiles.py
│   │   │   ├── analysis.py
│   │   │   └── reports.py
│   │   ├── providers/               # Source interface, sentinel2, emit, local
│   │   ├── registry/                # SQLite, idempotent manifests and status
│   │   ├── geo/                     # Grid, GLT, CRS, scaling, windows, alignment
│   │   ├── science/                 # Quality masks, indices, SAM, temporal, severity
│   │   ├── storage/                 # Actual COG/Zarr/mmap, bounded handles
│   │   ├── jobs/                    # Ingestion, refresh and preparation states
│   │   ├── evaluation/              # Protocol, baselines, metrics, ablations
│   │   ├── reports/                 # Zonal aggregation, deterministic PDF/CSV
│   │   └── observability/           # Timings, logging without secrets
│   ├── tests/unit/
│   ├── tests/integration/
│   └── pyproject.toml
├── engines/spectral-rs/             # Implement only if profiling supports it
├── scripts/                        # Fetch/import/normalize/eval/benchmark/run
├── configs/                        # Sensor mapping, dev protocol, versioned rules
├── datasets/                       # Local data volume; gitignore raw/derived data
│   ├── raw/
│   ├── normalized/
│   ├── tiles/
│   └── registry/
├── manifests/                      # Shareable source IDs, provenance, split manifests
├── tests/                          # Cross-service, end-to-end and real-data checks
├── benchmarks/                     # Reproducible latency/CPU evidence; no large data
├── docs/
│   ├── architecture.md
│   ├── design-system.md
│   ├── requirements.md
│   ├── implementation-prompts.md
│   ├── phase-00.md ... phase-12.md
│   ├── evaluation-protocol.md
│   └── demo.md
├── .github/workflows/
├── .env.example
├── .gitignore
├── docker-compose.yml
├── Makefile
├── EVAL_REPORT.md
└── README.md
```

## Boundaries and data contracts

- UI components render typed data and orchestrate requests. Do not implement a separate JavaScript scientific detector or calculate fake values client-side. Styling and charts use actual response; derived presentation formatting must preserve units/no-data.
- API routes validate input, delegate to services and serialize schemas. Provider modules implement remote discovery and local manifest import. No provider response becomes a scene until metadata and actual files are validated.
- Registry owns persistent scene/job identifiers and manifest status. Sources are immutable where feasible; normalized artifacts use scene ID, sensor, product version and pipeline/config version to avoid stale results. Prevent arbitrary path/URL access; signed URLs/tokens are transient.
- Geo module produces spatially aligned calibrated reflectance plus quality metadata. Science operates on explicit masks, band identifiers, source grid and dates; no web dependencies. Reports aggregate computed outputs with valid area denominators.
- Real-time path and dataset import converge on a canonical SceneSource/SceneRecord and common preparation process, so one pipeline is testable with either. Preserve sensor-specific resolution, band centers, acquisition time and quality. Use actual historical observations, not interpolation presented as measurements.
- Large scenes: use bounded AOIs, COG windows, chunked local storage, reusable transforms/handles and pixel-friendly layout. Do not keep duplicate large cubes in RAM. Tiles are real georeferenced imagery/derived rasters; cached actual data is permitted, canned answers are not.
- Rust optional via PyO3/Maturin only after Python profiling and same-results benchmarks. Go optional only for a demonstrated ingestion concurrency issue. Start with two Compose services and local data volume; add services only for a real dependency.

## API contract to establish during phases

Prefer same-origin frontend proxy to local FastAPI or explicit local CORS. Version app endpoints consistently under `/api/v1`. Route names are a target; document changes in OpenAPI and typed clients.

| Method and path | Purpose |
|---|---|
| GET /healthz | Process health |
| GET /readyz | Scene/data readiness as relevant |
| POST /api/v1/scenes/search | AOI/date/provider catalog search |
| GET /api/v1/scenes | Known scenes and availability |
| GET /api/v1/scenes/{scene_id} | Scene metadata, coverage, provenance |
| POST /api/v1/ingestion/fetch | Start real catalog asset retrieval |
| POST /api/v1/ingestion/import | Safe local manifest or approved upload |
| GET /api/v1/jobs/{job_id} | Queued/running/ready/error/no-new-data |
| POST /api/v1/scenes/{scene_id}/prepare | Prepare normalized scene and real analysis |
| GET /api/v1/pixel?scene_id=&lon=&lat= | Combined ready-scene spectrum, quality, indices, reference and history |
| GET /api/v1/tiles/{scene_id}/{layer}/{z}/{x}/{y}.png | Actual RGB/stress/quality tile |
| POST /api/v1/analysis/summary | Actual AOI/district statistics and coverage |
| POST /api/v1/reports | Generate structured brief and export |
| GET /api/v1/reports/{report_id}/download | Actual generated artifact |

Example response **contract**, not data to prefill your app:

```text
SceneRecord: scene_id, sensor, product, version, source_item_id,
  acquired_at, ingested_at, footprint_geojson, native_resolutions,
  bands, local_artifact_ids, status, quality_warnings, pipeline_version

PixelResponse: scene_id, sensor, acquired_at, lon, lat, native_resolution,
  analysis_resolution, covered, analysis_status, rejection_reasons,
  samples[{band_id, wavelength_nm, reflectance|null, quality_flags}],
  indices{ndvi|null, ndre|null, ndmi|null, sam_angle|null},
  severity{score|null, category|null, contributing_factors},
  reference{...}|null, temporal_observations[], timing_ms

JobStatus: job_id, state, progress_if_known, message, scene_id|null,
  updated_at, retryable, error_code|null
```

Use explicit null/unknown/invalid states; never serialize NaN/Infinity. Distinguish raw available calibrated samples from excluded analytical observations. API should include enough reason codes to translate states accurately.

## Test execution and evidence

Use `make setup`, `make dev`, `make test`, `make lint`, and later `make eval INPUT=... SEED=42` or document exact equivalents. Keep testing tiers separate: deterministic unit, integration with genuine data, live provider smoke, Playwright real loaded scenes, browser latency, and offline local-data E2E. Phase notes record commands and actual outcomes. Keep tests in the same commit as their corresponding behavior. Real-data availability and independent labels can limit measured validation; do not hide missing evidence. Official pass condition is <500 ms for a complete actual pixel curve on a loaded scene.
