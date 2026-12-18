# SpectraEarth — SDG-01 coding-agent implementation prompts

**HackKumbh 2026 • 18–19 December 2026 • Mission A: Agriculture stress**

A phased implementation guide for a coding agent working in your actual Git repository. The primary goal is a scientifically defensible, locally runnable Web GIS that detects potential crop stress from genuine satellite cubes and renders a complete available pixel spectrum in under 500 ms.

## How to use this guide

1. Give the coding agent the official participant handbook and the SDG-01 sheet along with this file. If using the companion agent kit, place AGENTS.md at the repository root, the docs in docs/, and preserve .agents/skills/. Review/merge existing instructions and give the individual prompt for the current phase.
2. Paste **Prompt 00** first. It establishes the project contract and repeatable developer workflow.
3. Paste Prompts 01–12 individually, in order, within the same repository. If using different agents, have each read the committed `AGENTS.md`, phase notes, and Git history before making changes.
4. Let the agent implement, run tests, inspect results, fix problems, and make one meaningful commit for that phase. Review the result before starting the next prompt.
5. Commit only genuine completed work. Keep the normal Git timestamps and author identity. A failing test or unavailable satellite scene must be reported honestly; never manufacture a passing output or a Git history.

The prompts are intentionally scoped by engineering milestone. They are not instructions to submit an existing project wholesale. Do not copy an unverified repository. If reusing licensed code, retain its attribution and comply with the organizers' reuse rules.

## Persistent engineering and design context

Use the companion agent kit as project-local context. `AGENTS.md` defines global behavior; `docs/architecture.md` specifies file ownership, runtime contracts and API schema; `docs/design-system.md` specifies Scientific Atlas. The skills `scientific-atlas-ui`, `orbital-data-integrity` and `phase-verification` provide targeted workflows. Explicitly read them when the coding tool does not auto-discover project-local skills. The prompts below are also self-contained enough to use individually.

### Scientific Atlas interface (mandatory)

Open directly into Overview at `/`. No landing page, app authentication or onboarding. Exactly four persistent navigation items:

| Navigation | Route | Function |
|---|---|---|
| Overview | `/` | Regional summary, actual imagery, observed conditions and recent observations |
| Data Explorer | `/explorer` | Live search and local dataset loading, scene selection, map and layers |
| Spectral Microscope | `/microscope` | Pixel spectrum, measured bands, quality decisions and temporal change |
| District Reports | `/reports` | Computed district/AOI area statistics, priorities and exports |

Compact collapsible sidebar (about 232 px expanded / 64 px collapsed) with logo and satellite-source information; consistent header with page context, region/AOI, active observation and date, source/mode and refresh controls. Preserve context across routes. At narrow widths use a drawer with the same four items and stack panels.

| Theme token | Exact hex |
|---|---|
| Canvas | #F1F4F8 |
| Cards and surfaces | #FFFFFF |
| Borders and dividers | #DCE3EB |
| Primary accent | #2457D6 |
| Primary text | #142033 |

Uses green, yellow, orange and red exclusively for environmental severity (map overlays, severity labels and legends). Operational errors, job status and connection indicators use neutral/blue styling and explicit accessible text. Unknown/no-data should be visibly distinct from severity. Use Space Grotesk headings, Geist Sans body and interface, IBM Plex Mono coordinates, wavelengths, reflectance and metrics. Use local licensed font assets/fallbacks and preserve offline operation. Subtle borders, minimal shadows, moderately rounded corners, clean outlined icons, balanced spacing and restrained animations. Avoid excessive gradients, decoration and clutter; real imagery and scientific graphs are the focus. Never fill visual gaps with dummy measurements, imagery, fake overlays or invented states.

### Repository structure (target)

```text
SpectraEarth/
├── AGENTS.md
├── .agents/skills/{scientific-atlas-ui,orbital-data-integrity,phase-verification}/SKILL.md
├── apps/web/src/
│   ├── app/(atlas)/{layout,page,explorer/page,microscope/page,reports/page}.tsx
│   ├── components/{shell,ui,maps,charts,feedback}/
│   ├── features/{overview,explorer,microscope,reports}/
│   └── lib/{api,state,performance}/
├── apps/web/{public/fonts,tests,e2e}/
├── services/api/app/
│   ├── api/v1/                 # Typed HTTP boundary
│   ├── schemas/                # Pydantic domain contracts
│   ├── providers/              # Sentinel-2, EMIT, local imports
│   ├── registry/               # Scene/job manifests
│   ├── geo/                    # Calibration, orthorectification, alignment
│   ├── science/                # Indices, masks, reference, time, severity
│   ├── storage/                # COG, Zarr/mmap, bounded data access
│   ├── jobs/                   # Fetch/refresh/prepare state
│   ├── evaluation/             # Fixed protocol, comparators, metrics
│   ├── reports/                # Real area and deterministic export
│   └── observability/          # Timings, sanitized logs
├── services/api/tests/{unit,integration}/
├── engines/spectral-rs/        # Optional, after profiling
├── scripts/                    # Fetch, import, normalize, eval, benchmark
├── configs/                    # Versioned science rules
├── datasets/                   # Local raw/derived data; excluded from Git
├── manifests/                  # Source provenance and split definitions
├── benchmarks/                 # Lightweight measured evidence
├── docs/{architecture.md,design-system.md,requirements.md,phase-XX.md,demo.md}
├── .github/workflows/
├── Makefile
├── docker-compose.yml
├── .env.example
└── EVAL_REPORT.md
```

Keep routes and UI feature modules separate, API handlers thin, science independent of HTTP, and raw datasets out of Git. Shared SceneSource/SceneRecord feeds normalization in both modes; selected-scene PixelResponse exposes real measured wavelength/reflectance samples (nullable with quality), source date/resolution, rejection reason, computed indices/severity, reference/history and timing. Use same-origin frontend proxy or explicit local CORS, typed validated responses, stable versioned API and documented errors.

## Definition of a successful project

| Requirement | Implementation |
|---|---|
| Live mode | Search public satellite catalogs for the user's AOI and requested dates; fetch newly published observations automatically when available. |
| Dataset mode | Import genuine local NASA EMIT NetCDF or Sentinel-2 COG assets plus geospatial metadata, and process them through the same pipeline. |
| Spectral physics | Chlorophyll-sensitive red-edge features, moisture-sensitive NIR/SWIR, vegetation indices, reference-signature comparison and quantitative temporal differences. |
| Confounder rejection | Cloud, cloud-shadow, NoData, invalid wavelengths, water, bare soil, bright roofs and non-crop surfaces; show quality and reasons on inspection. |
| Spectral microscope | Any valid coordinate in a loaded swath, including rejected cloud/roof pixels, can be inspected. Display measured wavelengths, raw calibrated reflectance, reference and temporal curves, quality flags and deltas. |
| Evaluation | Confounder false-positive reduction over a naive single-band threshold, RGB-based lead-time comparison for Mission A, actual browser click-to-curve latency, and ablation/failure analysis. |
| District brief | Export computed affected/valid/unknown area, priority inspection areas, trends, data dates, confidence and caveats. |
| Performance | Every tested stage-style click should render the full available curve in <500 ms on the demonstration machine. |
| Reproducibility | Public GitHub repository, reproducible setup, runnable local app, one-page `EVAL_REPORT.md`, one-command evaluation, frozen submission commit. |

**Meaning of realtime:** The interface computes results on demand and checks catalogs periodically for the latest published observations; a satellite does not continuously observe the same farm. Always display acquisition time, ingestion time, age, and source. When no new data exists, say so. A 500 ms query target applies to a ready, loaded scene, not a remote download that has yet to complete.

## Suggested phase order and commit history

The time estimates are planning assumptions for a 24-hour hackathon, and include testing. Prioritize the scientific core and validation over optional infrastructure.

| Phase | Approx. hours | Commit |
|---|---:|---|
| 00 — Foundation | 1 | `chore: bootstrap reproducible SDG-01 workspace` |
| 01 — Live public-catalog ingestion | 2 | `feat: add live Sentinel-2 and EMIT scene discovery` |
| 02 — Dataset import and scene registry | 1.5 | `feat: support local orbital datasets and provenance` |
| 03 — Geospatial normalization | 2 | `feat: normalize authentic reflectance cubes and quality layers` |
| 04 — Spectral physics and confounder masks | 3 | `feat: implement spectral stress indicators and confounder rejection` |
| 05 — Temporal analysis and validation design | 2 | `feat: add temporal stress detection and fixed evaluation baselines` |
| 06 — Pixel API and raster tiles | 2 | `feat: serve runtime spectral queries and georeferenced map tiles` |
| 07 — Interactive Web GIS | 3 | `feat: build spectral microscope and live dataset dashboard` |
| 08 — District action brief | 1.5 | `feat: export district-level agricultural intelligence` |
| 09 — Performance profiling and optional Rust | 2 | `perf: optimize and benchmark spectral query pipeline` |
| 10 — Quantitative evaluation | 2 | `test: evaluate confounder rejection RGB lead time and latency` |
| 11 — Reliability and deployment | 1 | `fix: harden demo ingestion and offline-ready scene workflows` |
| 12 — Submission and freeze | 1 | `docs: complete SDG-01 evaluation and demo documentation` |
| **Total** | **24** | **13 meaningful milestones** |

---

## Prompt 00 — Bootstrap the project and establish engineering rules

Copy this prompt to the coding agent first.

```text
Act as a senior remote-sensing engineer, full-stack engineer and QA engineer. Build a hackathon project named SpectraEarth for HackKumbh 2026 SDG-01, Orbital Planet Health Monitor, Mission A (agriculture stress). Read the supplied handbook, especially global rules and pages 32–34, and the supplied SDG-01 sheet. Treat them as authoritative.

We will implement one phase at a time. This phase is FOUNDATION ONLY. Do not implement future phases prematurely. Read and preserve the supplied AGENTS.md, docs/architecture.md, docs/design-system.md and project-local skills if present. Use the target tree and API/manifest contracts. If those files are not supplied, create equivalent repository guidance from this prompt and the guide; do not replace a stronger existing project contract.

PROJECT CONTRACT
- Pure software. Real NASA EMIT L2A NetCDF (285 bands, approximately 380–2500 nm, 60 m; handbook collection C2408750690-LPCLOUD) and ESA Sentinel-2 L2A real COG (12 bands + SCL; Planetary Computer collection sentinel-2-l2a). Use Sentinel-2 for repeated high-resolution monitoring and EMIT for dense spectral inspection where actually available.
- Users can select an Indian AOI/farm and fetch recent/historical scenes, or import supplied real .nc/COG assets. Both modes converge on the identical normalization and detection pipeline. Auto-refresh checks for new observations; never claim real-time satellite capture.
- Real raw reflectance and wavelengths from the source, no synthetic imagery, no hardcoded detection pins, no canned judge answers, no invented bands, no interpolation presented as measurements. Synthetic numerical arrays may be used only in isolated unit tests, never the running app or judging data.
- LLM use is limited to optional action-brief text based on verified results. Implement deterministic report text first. No LLM in detection.
- Need credible confounder false-positive reduction against a naive single-band threshold, RGB lead-time validation for Mission A, ablation, and complete click-to-render latency <500 ms. No blind-data tuning or invented metrics. Use real observations with transparent limitations.
- Keep the app useful with a saved real local scene if internet access fails. An arbitrary unknown pixel in the loaded swath must be computed on demand. A new judge-supplied raw scene must be importable without recognizing or special-casing it.
- Default stack: Next.js + TypeScript + Tailwind + shadcn/ui; MapLibre GL JS; Plotly (or comparably lightweight chart); Python + FastAPI + rasterio/GDAL, xarray/rioxarray, NumPy/SciPy, earthaccess, PySTAC, planetary-computer; TiTiler; local COG and Zarr or mmap; SQLite for metadata, DuckDB spatial only if helpful. Docker Compose. Rust via PyO3/Maturin and Rayon is an optional accelerator for measured bottlenecks. Go is optional and only for a justified background ingestion workload.
- Target commodity laptop (16 GB RAM), bounded memory, CPU-first operation, appropriately sized cropped AOIs and windowed reads. Avoid needless microservices or Kubernetes.
- No secret keys, tokens, personal farm coordinates supplied by others, raw multi-GB data, build products or unlicensed material in Git. Use example configs and documented local data paths.

WORKFLOW (persist in AGENTS.md)
1. Inspect existing files and git status, respect user modifications, and read the project contract.
2. Implement the requested milestone fully; avoid unrelated changes.
3. Add or update unit tests, integration tests and browser tests where appropriate. Run the actual commands, examine failures and fix them; never merely generate tests or claim unrun tests passed. Real-data smoke tests are separate from deterministic offline unit tests. Record real-data input IDs and exact results.
4. If upstream network, credentials, scene coverage or test prerequisites are unavailable, continue with independent work. Record the specific blocker and mark affected tests NOT RUN or FAILED; do not substitute fake data or declare the affected requirement complete.
5. Run relevant previous-phase regression tests, lint/type checks and build checks. Add concise docs/phase-XX.md notes with implementation, test commands, pass/fail/skip counts, limitations, measured results and prerequisites. Use meaningful assertions and do not weaken previous tests just to pass.
6. Run git diff --check and inspect git diff/status. Stage only relevant files and make the requested local commit when the phase is ready. Never rewrite history, backdate commits, force-push, auto-push, or make a meaningless empty commit. Use actual test results; if a blocker prevents acceptance, report it rather than committing a false-complete milestone.
7. At the end respond with changed files, actual command results, gaps/risks, and commit SHA/message. Then stop so the next phase can be requested.

PHASE 00 DELIVERABLES
- Inspect the repository and preserve existing work. Initialize Git only if it does not exist.
- Create a monorepo with apps/web, services/api, engines/spectral-rs (reserved optional module), scripts, tests, docs, and local datasets directory excluded from Git.
- Implement minimal working Next.js direct Overview route and persistent (atlas) layout with compact collapsible Sidebar, contextual Header and four primary routes Overview (/), Data Explorer (/explorer), Spectral Microscope (/microscope), District Reports (/reports). Only create honest empty/coming-in-next-phase states with usable shell; no fake data, dummy satellite imagery or inactive buttons that pretend functionality. No landing/auth/onboarding. Include source-information area and use shared region/observation state. Use exact theme CSS tokens (#F1F4F8, #FFFFFF, #DCE3EB, #2457D6, #142033), fonts Space Grotesk headings, Geist Sans interface, IBM Plex Mono numeric data, local licensed fonts/fallbacks, restrained neutral surfaces, severity colors exclusively for environmental meaning. Build shared theme and file boundaries now, not full dashboard. FastAPI /healthz, environment/config loading, dev workflow, .gitignore, .env.example. Pin compatible dependency versions and commit lockfiles. Document macOS ARM64/Linux setup.
- Create Docker Compose with web and api using a read-only or explicitly designated data volume; no unnecessary Redis/PostGIS/queue service at this stage. Provide native development alternative.
- Preserve/merge the supplied AGENTS.md, design and architecture docs and .agents/skills/ (scientific-atlas-ui, orbital-data-integrity, phase-verification); add docs/requirements.md linking each handbook requirement to planned phases, README.md and clearly marked EVAL_REPORT.md template. No claimed results. Confirm stable app paths, providers/geo/science/registry/storage/evaluation service boundaries, tests/benchmarks and gitignore for raw and normalized datasets.
- Set up reproducible Makefile or scripts. At minimum introduce make setup, make dev, make test, make lint (or document equivalent commands); extend with make eval later.
- Add initial CI and health/build smoke tests. Establish stable test conventions: offline deterministic tests, optional actual-data integration tests requiring credentials/data when necessary, and Playwright E2E later.

TEST AND ACCEPTANCE
- Backend /healthz responds with actual server status.
- Web opens directly into Overview; shell has exactly four navigation items, correctly styled neutral colors and fonts/fallbacks, sidebar collapses and routes work, no fake scientific values, and production build succeeds. Inspect desktop and mobile layouts; no page overflow.
- Python test suite, frontend typecheck/lint and Docker Compose config validate. Attempt local app startup via the supported environment and check health endpoints. Record any unavailable Docker runtime separately.
- Verify secrets and data are ignored, instructions match actual commands and workspace paths.
- Make the genuine Phase 00 commit: chore: bootstrap reproducible SDG-01 workspace
```

## Prompt 01 — Build live satellite discovery and retrieval

```text
Implement Phase 01 only. Read AGENTS.md and docs/requirements.md, inspect the previous commit, and follow the test-and-commit workflow. Deliver real live acquisition from public data catalogs. Read .agents/skills/orbital-data-integrity/SKILL.md and phase-verification. Place source-specific code in services/api/app/providers, registry and jobs; keep typed route handlers in api/v1 and schemas. Use explicit state/error codes to enable Data Explorer and global header to show true status and acquisition freshness; do not use severity colors for operational states.

Implement an acquisition provider abstraction with search(AOI, time range, optional scene cloud coverage), get_scene and fetch/stream methods. Accept WGS84 bounding boxes and GeoJSON polygon AOIs (longitude first), validate bounds, geometries, date windows and resource limits. Use actual source IDs and timestamps.

SENTINEL-2
- Use PySTAC against https://planetarycomputer.microsoft.com/api/stac/v1, collection sentinel-2-l2a, with planetary-computer URL signing.
- Request actual L2A B01,B02,B03,B04,B05,B06,B07,B08,B8A,B09,B11,B12 plus SCL. Look up assets by real catalog metadata with explicit asset mapping, and verify complete required layers. No B10 invented for L2A.
- Support latest and range queries, scene pagination or bounded results, cloud metadata, exact AOI intersection and scene coverage. Scene-average cloud percentage is a filter/hint, not proof of clear farm pixels.
- Use COG windowed HTTP range reads or a bounded AOI download rather than downloading entire huge scenes by default. Preserve source ID and source metadata; never log signed URLs.
- Retry transient errors with bounded exponential backoff, renew expired signed URLs and avoid repeated downloading.

NASA EMIT
- Use earthaccess and Earthdata credential configuration (no secrets committed). Search the official L2A reflectance collection ID from the handbook; inspect actual collection/version and choose supported official version transparently if catalog IDs differ. Retrieve actual NetCDF with wavelength metadata, geolocation/GLT and quality/mask assets where available.
- Find and document at least one real Indian swath with farmland and potential confounders, preferably overlapping Sentinel-2 coverage. Search a reasonable historical range early; do not assume Nagpur, Pune or any exact farm has EMIT coverage.
- If access needs user-supplied credentials or no matching scene exists, surface that explicitly and continue the Sentinel-2 path. Do not fabricate EMIT data or pretend a thin curve is hyperspectral.

LIVE REFRESH
- Build a bounded background refresh job or CLI (Python initially) with state queued/running/ready/error/no-new-data. It should check a selected AOI/date range for newly published scenes, deduplicate by source ID/version and preserve last successful observations. Refresh check interval configurable (e.g. hourly); use on-demand search too.
- Provide API endpoints for searching sources, listing discovered scenes, starting a retrieval job and reading its status.
- Build small, documented CLI commands, such as scripts/fetch_scene.py --sensor sentinel2 --bbox ... --start ... --end ..., and corresponding EMIT command. Output a source manifest and actual raw/cropped data references. Specify whether a crop fully covers the AOI.
- Show truthful error / partial coverage / latest timestamp metadata. A temporarily unavailable provider may not silently change the sensor, geography or observation date.

TEST
- Unit test malformed inputs, pagination, asset mapping, missing required bands, retry and token expiry, duplicate jobs, empty search and network failure. Mock HTTP transport only inside tests.
- Run at least one genuine Sentinel-2 catalog search and actual AOI COG read; verify acquisition date, ID, nonempty numeric values and CRS. Run EMIT real search/download/read smoke test when authorized credentials and coverage exist. Record real output or explicit blocker.
- Test background refresh twice with the same source results; expect no duplicate data. Confirm no token is committed/logged.
- Run previous regression tests and lint. Save phase evidence and commit:
feat: add live Sentinel-2 and EMIT scene discovery
```

## Prompt 02 — Implement local dataset mode and unified scene registry

```text
Implement Phase 02 only. Read the contract, current live provider implementation and phase notes and orbital-data-integrity skill. Build a local dataset ingestion path for real judge-provided or predownloaded orbital data. Do not introduce fake demo datasets. Place local provider and registry code in services/api/app/providers and registry, validate in schemas and expose import/status routes; preserve one canonical scene contract. Keep manifests lightweight and data volumes ignored. Expose truthful import and local readiness states without requiring app authentication.

- Accept NASA EMIT .nc scenes with their actual grouped metadata and quality products. Accept Sentinel-2 COG/GeoTIFF bands plus SCL with a local STAC item or documented manifest. Allow an approved local directory as input and safe file uploads if needed for a pleasant demo. Provide examples of manifest schema only; no fabricated reflectance presented as real observations.
- A Sentinel-2 manifest records source collection/item/version, observed date, sensor, coordinates or geometry, band-to-file mapping, wavelengths or band identifiers, scale/offset and quality information. Read file CRS and transformations from file metadata; validate against manifest. EMIT uses actual wavelength and geolocation/quality metadata. Missing essential metadata must produce a precise remediation error, not guessed scientific values.
- Validate format, raster dimensions, coverage, NoData, metadata, data availability and supported sensor; reject corrupt/unsupported inputs. Use a local allowlisted path or sandboxed upload directory with bounded sizes and prevent path traversal, arbitrary internal network fetches or untrusted URLs.
- Create a SQLite scene registry and manifest with stable scene ID, sensor/product/version, actual acquisition UTC, ingestion UTC, local assets, provenance source ID/URL without temporary secrets, checksums for local assets, AOI coverage, status and quality warnings. Make registry operations idempotent.
- Store raw assets unchanged where feasible. Keep derived crops clearly identified. Local and live inputs must feed a single canonical SceneSource contract used by future phases; no duplicate science pipeline.
- Implement CLI import with explicit input path/manifest, scene listing and API routes to import/select scenes. The app must handle both live and local modes without any network calls for a complete local dataset.
- Preserve actual timestamps and footprints; do not present archived local data as newly acquired.

TEST
- Unit test accepted manifest schema, incorrect band mapping, missing SCL/GLT as applicable, invalid geolocation, path escape, duplicates, corrupt files, partial coverage and no default synthetic fallback.
- Exercise ingestion on real Sentinel-2 assets and real EMIT NetCDF when available. Use the exact same real captured scene in live-import versus local-import paths and compare validated metadata and selected raw pixel values.
- Disable network access for local import smoke test. Test recovery after restarting the app and inspect registry.
- Run all available regressions; document the exact command to import an unseen judge dataset. Commit:
feat: support local orbital datasets and provenance
```

## Prompt 03 — Normalize satellite data and create spatially correct cubes

```text
Implement Phase 03 only. Read the persisted contract and orbital-data-integrity skill; use the common SceneSource from Phase 02. Own calibration, GLT, CRS, windows and alignment under services/api/app/geo; artifact handles/layout and bounded reads under storage; separate files by logical responsibility and place unit/integration tests alongside the API test convention.

Build the scientific geospatial normalization engine with rasterio/GDAL, xarray/rioxarray and NumPy.
- For Sentinel-2 L2A, honor provider/product scale and offset metadata (including processing-baseline differences; avoid double-applying offsets). Convert stored values to calibrated reflectance. Keep NoData separate from real zero and retain measured values. Sentinel-2 L2A is already orthorectified; validate CRS and transform before aligning. Choose an explicit 20 m analysis grid for red-edge/SWIR agriculture features, retaining native source-resolution information for all bands. Use suitable continuous resampling for reflectance and nearest-neighbor for categorical SCL/masks.
- For EMIT, read actual groups, wavelength list, good-band metadata, reflectance and quality products. Use the official geolocation lookup table (GLT), geotransform and CRS to orthorectify unprojected data; handle 1-based GLT indices and invalid entries according to official product semantics. Do not re-orthorectify a product that is already correctly projected. Preserve actual band centers (~381–2493 nm for the nominal 285-band instrument) and source-quality flags.
- Keep Sentinel-2 and EMIT sensor-specific cubes. Cross-sensor comparison requires compatible bandpass treatment and spatial aggregation with acquisition time and resolution displayed. Do not fabricate 285-band curves by interpolating Sentinel-2 or merge observations from different dates as if simultaneous.
- Represent time, y, x and spectral dimensions explicitly with CRS, affine transform, band/wavelength metadata, quality layers, NoData validity and provenance. Orthorectify before temporal comparison, align same-sensor observations to common grids with checked spatial overlap, handle AOI crossing grid/tile boundaries correctly or report partial coverage transparently.
- Persist authentic normalized reflectance as local COG(s) and/or Zarr/memory-mapped arrays; raw source assets are cached for reproducibility. Design windowed/block data access and a configurable memory budget for 16 GB systems. No uncontrolled full-swath array loads or redundant copies.
- Keep a raw measured spectrum access interface (calibrated physical reflectance before vegetation masking) plus an analysis-quality mask. The future pixel viewer must be able to show raw valid observations even where analysis rejects the pixel.
- Implement coordinate conversion lon/lat to native row/col (and reverse) with explicit pixel-center convention, bounds validation and correct handling of differing sensor footprints.
- Export normalization CLI/status/logs and registry-derived artifact metadata.

TEST
- Use isolated tiny arrays for math, scale/offset, NoData, nearest categorical resampling, GLT valid/invalid addressing and known affine transforms. Test coordinate round-trip, outside-coverage, mixed resolution, geometry intersection and nodata.
- Use real Sentinel-2/EMIT scenes as available, inspect band count and physical values, cross-check a selection against independently read source pixels, verify footprints and CRS alignment. Record exact sensor, native resolution and checked observations.
- Verify a real EMIT scene yields its actual wavelength sequence and quality flags, without synthetic points; show an explicit coverage warning if EMIT is unavailable.
- Exercise memory bounds on an AOI and report peak RSS. Verify no data leakage through source/derived manifests.
- Run regressions, document limitations and commit:
feat: normalize authentic reflectance cubes and quality layers
```

## Prompt 04 — Spectral analysis and confounder rejection

```text
Implement Phase 04 only. Read orbital-data-integrity and phase-verification. Build an explainable, physically grounded agriculture detection engine over normalized real data in services/api/app/science/{indices,masks,sam,severity} modules or equivalent. Keep thresholds in versioned configs, quality reasons as typed codes and computation independent of HTTP. Start with vectorized NumPy/SciPy; Rust optimization belongs to Phase 09. Do not use an LLM for science.

Compute aligned, calibrated reflectance indices with validity checks:
- NDVI = (B08 - B04)/(B08 + B04).
- NDRE = (B8A - B05)/(B8A + B05).
- NDMI = (B8A - B11)/(B8A + B11).
- Optional red-edge chlorophyll index using a documented band pair (e.g. B8A/B05 - 1) and a documented red-edge slope or continuum/absorption feature on EMIT.
- For EMIT, use actual valid wavelength centers and appropriate spectral windows or sensor bandpass aggregation; document chosen wavelengths and why they represent visible chlorophyll absorption, red edge, NIR/SWIR water-related behavior. Use quality-aware spectral angle mapper (SAM) against a fixed, justified healthy-vegetation reference from development/historical observations, matching sensor and bands. Handle zero norms, invalid bands, insufficient overlap and numerical stability.
- Algorithms must return uncertainty/unknown where data are missing, saturated or unusable. Do not report exact nitrogen concentration, disease diagnosis, soil moisture units or guaranteed future damage without calibrated ground truth.

Confounders:
- Apply SCL categorical masking on Sentinel-2 for clouds, shadows, snow/ice, invalid and water classes as appropriate; document class policy. Apply EMIT masks/uncertainty and unreliable water-vapor wavelength flags for hyperspectral analysis. Distinguish band exclusion from pixel exclusion. Retain available measured values and flags for the raw viewer.
- Build explainable bare-soil and bright-roof/industrial/quarry rejection using historical vegetation persistence plus spectral/land-cover criteria and quality masks (Phase 05 adds full temporal comparison). Avoid filtering true stressed vegetation solely because present NDVI is low. Do not assume SCL alone perfectly identifies all roofs.
- Store multiple boolean masks or a reason bitmask, valid coverage, physically derived score features and source reference. Show explicit reasons when a pixel is excluded.
- Define a naive single-band threshold baseline (for example a calibrated red-band reflectance threshold, direction and threshold selected on development data), applied to the same eligible evaluation extent without the improved confounder filtering. Keep it separate and configurable with version/parameters. Do not tune on blind data.
- Build a severity engine interface and initial documented thresholds that Phase 05 will calibrate only on dev data. Expose runtime calculations on arbitrary windows and individual pixels, and computed georeferenced layers. Cache raw normalized inputs and reusable tiles only; no hardcoded detection coordinates or precomputed judge answer lookup.

TEST
- Unit test hand-calculated indices and SAM using clearly isolated small arrays, zeros, all invalid values, wavelength gaps and mask precedence. Test clouds, shadows, water, NoData, bright roofs, bare soil and stressed crop survival. Numerical output tolerances must be explicit.
- On genuine satellite scenes, verify indices against independent NumPy expressions on selected pixels, inspect source/quality masks and compare baseline vs improved excluded pixels. This is a diagnostic smoke test; formal evaluation later.
- Verify raw spectral queries still work for rejected pixels with available calibrated measurements. Confirm every detection is reproducible from actual source data and config.
- Run regressions and commit:
feat: implement spectral stress indicators and confounder rejection
```

## Prompt 05 — Temporal stress detection and fair evaluation design

```text
Implement Phase 05 only. Read orbital-data-integrity and phase-verification. Add real multi-date agriculture analysis, historical references, severity and a reproducible evaluation specification. Place time/reference logic in science and fair comparators/events in evaluation. Record fixed rules in configs and split definitions in manifests. Do not inspect or tune against judge/blind inputs.

- On properly co-registered observations, compute per-pixel temporal deltas and region histories using common valid pixel intersections. Preserve observation dates and missing/cloud intervals. Use same-sensor comparison by default; no undocumented cross-sensor differences.
- Derive a healthy reference from documented historical/development observations with crop/season compatibility and quality filtering. Use only past observations for detection at time t. Fix selection strategy, thresholds, persistence and weighting on dev data. If data are insufficient, label insufficient history/unknown. Separate natural phenology, harvest/seasonal change and possible stress as far as data allow; report ambiguity.
- Define interpretable severity 0–100 (e.g. weighted normalized declines in NDRE, NDMI, NDVI, SAM anomaly and persistence) with documented scale and limits. Weights are experimental and need dev calibration. Include contributing measurements, valid coverage and uncertainty per result. Do not imply severity is a validated probability.
- Define the mandatory RGB-only comparator using B04/B03/B02 reflectance (e.g. excess-green or normalized visible-color change) and a fixed anomaly threshold. Select and calibrate all thresholds on dev data only. For a fair lead-time comparison use the same field/pixel footprint, comparable observation dates, validity masks and event window, and independently verified event evidence where possible. Fix the event definition and persistence strategy before blind evaluation.
- Create split manifests with disjoint geographic fields/scenes and chronological periods as suitable, read-only blind assignments and fixed seed. Prevent data leakage through reference fitting, threshold selection, normalization statistics, labels or artifact generation. Keep raw source provenance and version for reproducible experiments.
- Define independent exclusion/positive labels for clouds, shadows, bright roofs, bare soil and valid crop events using documented external/manual evidence. Do not generate ground-truth labels from the detector or its own masks. Labels used as evaluation references must never be provided as input to the solver.
- Implement functions and CLI for event detection, temporal deltas, severity and baseline comparisons. Evaluate only development examples during this phase. Store evaluation protocol, thresholds and seed before blind evaluation, and note what ground truth is absent.
- Lead-time metric will compare first spectral alert date and first RGB alert date, using matched valid acquisitions. Lead = RGB alert date minus spectral alert date in days. Report missed/censored detections separately, sample size, cadence and any absent field validation; a lead in proxy signals alone is not proof of real crop damage prevention.

TEST
- Unit tests for temporal ordering, co-registration validity, missing dates, future leakage, threshold boundaries, persistence, severity range, reference matching and no-evidence handling.
- Prove blind labels/inputs are not read by fitting paths. Verify deterministic results for the same config and seed. Test a tiny example for lead-day sign and missed cases (unit test only).
- Run dev evaluation on real co-located Sentinel-2 dates; inspect actual RGB and spectral timelines and confounder behavior. If suitable historical evidence is missing, report the limitation and prioritize obtaining it without claiming results.
- Freeze protocol/threshold config, run regressions, commit:
feat: add temporal stress detection and fixed evaluation baselines
```

## Prompt 06 — FastAPI, spectral microscope endpoint and GIS tiles

```text
Implement Phase 06 only. Read architecture, orbital-data-integrity and phase-verification. Connect registry, normalization and analysis to runtime API and genuinely computed raster visualization. Define typed SceneRecord/PixelResponse/JobStatus schemas and routes contract in OpenAPI, keep api/v1 thin, use storage and science modules. Align route naming and client types with the architecture contract. All UI-facing values must indicate source, null/unknown, units, data freshness and explicit quality/rejection categories.

- Provide versioned typed FastAPI endpoints for provider/AOI search, retrieval/import status, scene listing/details/coverage, normalized scene preparation, analysis and temporal layers, report summary, health and readiness. Reuse prior routes where already implemented; document OpenAPI.
- Implement GET /api/v1/pixel?scene_id=...&lon=...&lat=... with optional date/history parameters. In one request, convert coordinates, look up source measurements dynamically, compute actual indices, quality/rejection reason, reference spectrum and temporal deltas for the selected location. Return sensor, normalized and native resolution context, acquisition date, actual wavelengths/bands, raw reflectance values, quality flags, valid/unknown/no-data, and computed indicators. JSON cannot contain NaN/Inf; use explicit null and validity.
- Every reachable valid location should work, including clouds, roofs, soil and farmland. A valid rejected pixel returns the existing raw curve plus explanation, never a fabricated stress result. Out-of-bounds or missing observations have honest status/error.
- Keep local datasets open safely or use bounded handle pools, read only required chunks/windows, reuse static transformations and wavelength metadata. Prefer contiguous spectral values by pixel (e.g. suitable mmap layout or Zarr chunks) and bounded caches. Never perform a remote fetch per ready-scene click. Add timing instrumentation.
- Serve true georeferenced RGB, stress and quality-mask raster tiles from actual normalized data and computed results via TiTiler/morecantile or an equivalent correct COG tiler. API clients can choose scene_id and known layer; do not expose arbitrary file/HTTP paths. Return coverage bounds and tile metadata. Generate overlays through the scientific pipeline for any loaded scene; cache real tiles as appropriate, never hardcode overlays/pins/answers for judges.
- Return map tiles for empty/NoData areas transparently and keep quality/unknown legend separate from severe stress. Cap image size and workload, manage cancellation/errors, ensure consistent scene version keys.
- Make expensive ingestion/processing background jobs with status and queue limits; keep read-only pixel queries responsive. CORS/config for local app only as appropriate. No secrets in responses.

TEST
- API integration tests for real scene metadata, arbitrary coordinates, rejected pixels, outside scene, missing dates, validation and safe asset access. Independently compare API pixel arrays to real source/normalized raster, and raster tile alignment to known source coordinates. Test correct units.
- Test readiness, missing local files, concurrent pixel requests and bounded caches. Use actual scenes when available, mock only error transport and numerical unit scenarios in tests.
- Record actual API latency distribution on random pixels (cold/warm distinguished) and response sizes; browser latency comes later. No claimed <500 ms result from server-only timing.
- Run regressions and commit:
feat: serve runtime spectral queries and georeferenced map tiles
```

## Prompt 07 — Frontend: interactive spectral microscope and dual-mode dashboard

```text
Implement Phase 07 only. Read AGENTS.md, docs/design-system.md, docs/architecture.md, .agents/skills/scientific-atlas-ui/SKILL.md and phase-verification. Build a professional, responsive Next.js TypeScript dashboard using MapLibre GL JS with optional Deck.gl, Tailwind/shadcn, and Plotly or a performant chart. Connect every displayed scientific value to the real backend.

SCIENTIFIC ATLAS — GLOBAL DESIGN
- Open directly to Overview at /. No landing, authentication or onboarding. Persistent compact sidebar (about 232 px, collapsed 64 px), orbital mark/wordmark, exactly four outlined-icon navigation items Overview (/), Data Explorer (/explorer), Spectral Microscope (/microscope), District Reports (/reports), plus Sentinel-2 and NASA EMIT source info using genuine data state. Collapse toggle, accessible icon labels/tooltips, narrow-screen drawer.
- Consistent ~60–64 px header with contextual page info, selected Indian region/AOI, active source/scene, actual observation date, mode and refresh controls. Shared app state across pages, no stale selections. Header controls wrap gracefully; no unnecessary chrome.
- Scientific Atlas exact tokens main #F1F4F8, surfaces #FFFFFF, borders #DCE3EB, accent #2457D6, text #142033. Green/yellow/orange/red exclusively for meaningful environmental severity. Neutral/blue operational states, readable legends, distinct unknown/no-data. Subtle borders, minimal shadows, ~8–12 px rounding, clean outlined icons, moderate spacing, restrained animation, reduced motion. No decorative gradients, generic SaaS visual clutter or invented data.
- Typography Space Grotesk for page/section titles, Geist Sans for navigation and general UI, IBM Plex Mono for coordinates, wavelengths, timestamps and scientific metrics. Use local licensed font assets/offline fallback, no runtime external fonts. Headings 20–28 px and body 13–15 px, with restrained hierarchy and clear contrast.
- Repository structure: app/(atlas)/layout.tsx owns shell; page.tsx, explorer/page.tsx, microscope/page.tsx, reports/page.tsx are route compositions. components/shell owns AppShell/Sidebar/Header; components/maps map/layers/legend/compare; components/charts measured plots; components/feedback empty/error/loading; features/<page> domain-specific UI; lib/api typed backend access; lib/state shared AOI/scene/date; lib/performance timing. Reuse common components. Do not put entire application in one page file or duplicate API logic.

PAGE SPEC
- Overview shows selected region/observation and real scene status. Four compact computed metrics analyzed agriculture hectares, potential stress hectares, severe hectares, usable coverage %. When absent display unknown and action controls. Dominant real imagery/health map, truthful severity distribution/coverage and real timeline. Clicking to explore keeps same selection.
- Data Explorer contains Live Satellite and Local Dataset tabs, live AOI/date/source and scene discovery, local approved manifest/NetCDF/COG import, progress/error/freshness, actual scene footprints and tile layers. Side-by-side or swipe-controlled synchronized RGB versus computed stress/quality view; actual source and legend. Selection transfers to microscope.
- Spectral Microscope uses map-first split workspace and roughly 380–440 px inspector on wide screens. Click arbitrary covered pixel, raw measured reflectance vs wavelength (nm, unitless reflectance), actual source date/resolution and band quality, reference/history curves with distinct blue/neutral lines, computed NDVI/NDRE/NDMI and available SAM/deltas, confidence/reasons for cloud/roof/bare soil/unknown. Spectral curves from correct sensor only. Show actual dates in below-map temporal panel. Keep graph reusable and latency measured.
- District Reports uses current region or verified district, range and scene, actual area/valid/excluded/unknown denominators, severity distributions/trends and dynamic priority zones; show provenance/caveats. Until Phase 08 connects real export, display an honest unavailable export state. No fake PDF, chart or values.

MAIN UI
- Two working entry modes: Live Satellite (draw/select Indian AOI, date range, source, discover actual scenes, select and fetch, status, refresh) and Local Dataset (import/select genuine scene/manifest, load process, work without network when complete). Include actual acquisition date, data age, coverage, status, source and sensor.
- Interactive map with synchronized side-by-side or swipeable RGB versus processed stress view, quality/confounder overlay, legends, sensor resolution and AOI boundary controls. Use actual spectral data map tiles. A basemap is optional reference context and cannot be used as evidence for detection. Provide cached/local fallback for map context.
- Allow click anywhere in loaded scene, including cloud/roof/soil areas outside farm boundary. Inspector displays actual wavelength vs reflectance curve, current and historical same-sensor traces, comparable reference curve, per-band quality flags, index values, stress severity or rejection/unknown explanation. Use gaps/flags for missing or unreliable values. Sentinel-2 sparse measured band centers clearly labeled; EMIT densely measured curve only in available coverage. Never synthesize missing wavelengths.
- Show time-series/temporal differences, observation slider with actual dates, scene freshness and data-source badge. No stale responses from earlier clicks/dates: cancel prior requests or enforce request identity.
- Dashboard summary includes analysed area and stress categories, confidence/coverage notes and inspection priorities computed from backend when available. Prepare connected export UI for Phase 08; if not implemented yet, mark it clearly unavailable rather than fake.
- Design for examiner workflow: immediately accessible loaded scene selector, map-first layout, readable legends, visible coordinates, quick toggles. Loading/error/empty/offline states, responsive keyboard-friendly controls. No fabricated demo cards, placeholder heatmaps or fake data charts. Use local fallback data only if it is genuine and clearly dated.
- Reuse rendered graph, batch updates, avoid unnecessary map remounts/re-renders and send one combined pixel API query. Instrument browser performance from click event to final rendered curve, including API/network/serialization/graph paint. Distinguish response from render-complete event.

TEST
- Unit/component tests of typed API client, loading/error, null and quality flags, cancellation and out-of-order responses. Mock clients only for isolated tests.
- Run actual Next.js build, lint and typecheck. Run Playwright end-to-end against real local scene: select/import, inspect random pixels, compare plotted wavelengths to API values, click rejected and valid locations, switch date/layers, verify honest out-of-bounds. Test live search with real provider when reachable.
- Inspect screenshot evidence at 1440×900, 1280×800, 768×1024 and 390×844 with no overlap/page overflow; check console, keyboard/focus, accessible labels, reduced motion, exact theme/font styles and no misleading severity-colored generic status. Verify exactly four nav links, direct opening to Overview, sidebar collapse and persistence, route context continuity, mobile drawer, truthful empty/partial/offline state. Confirm offline font loading and no remote network per ready-scene click. Use real screenshots/results only, not fake imagery, then measure actual click-to-curve timings.
- Run regressions and commit:
feat: build spectral microscope and live dataset dashboard
```

## Prompt 08 — District-level impact intelligence and export

```text
Implement Phase 08 only. Read docs/design-system.md and architecture and applicable skills. Build useful, honest district/farm action briefs from actual computed outputs. Own aggregation/template/export in services/api/app/reports and UI in apps/web/src/features/reports with /reports route; reuse selected region/observation state and existing Atlas severity/unknown legend. Maintain neutral interface and use mono numerics.

- Accept verified local district boundaries or documented open administrative geometries and user-selected farm/AOI polygons. Do not invent district names or boundary geometry. Calculate areas with appropriate projected/equal-area methods or correct geodesic pixel area. Handle clipping, partial coverage, NoData, clouds and differing grid resolutions without double-counting.
- Aggregate total AOI/district area, observed area, valid analyzed agricultural area, excluded/unknown area, potential stress by severity in hectares, percentages with explicit denominator, date-to-date changes, and spatially derived priority inspection zones. Priority locations must be calculated from real results rather than hardcoded GeoJSON pins.
- Include data source IDs, sensor wavelength/resolution, acquisition window, last update and quality/coverage, scientific limitations, scores and contributing indicators. Clearly label provisional crop stress and recommend field verification rather than definitive diagnosis, fertilizer quantity or irrigation prescription.
- Implement deterministic report template using structured computed values and ReportLab or equivalent PDF tooling. Export a PDF and machine-readable JSON/CSV summary, allowing a selected district or farm. Integrate UI export, preview/feedback and error handling.
- Optional LLM only for rewriting report text from validated structured values, never for detection, thresholds, geometry or invented advice. Default to a no-LLM deterministic report so the demo works without any API.

TEST
- Unit tests with known-size geometry for area and denominators, partial intersection, unknown/no-data and empty/overlapping regions. Verify totals reconcile and field vs district scope is accurate.
- Generate a real report from a real scene, extract/read text and verify all headline values match API summary and source timestamps. Inspect PDF rendering. Ensure report includes caveats and no fabricated data. Test CSV/JSON export and browser download end-to-end.
- Run regressions and commit:
feat: export district-level agricultural intelligence
```

## Prompt 09 — Profile, optimize and add Rust only where useful

```text
Implement Phase 09 only. Read phase-verification and relevant science/UI skill. Prioritize the strict <500 ms map-click-to-full-curve requirement and stable memory. Measure first, optimize second. Do not replace working scientific libraries for language prestige. Preserve Atlas layout and real quality/spectral completeness during performance work; put browser benchmark instrumentation in web lib/performance, backend timing in observability, lightweight benchmark output under benchmarks, and any justified Rust extension in engines/spectral-rs.

- Establish a baseline on the same real scenes, machine, browser, set of seeded random valid/rejected locations and observation count. Measure browser click-to-actual-curve-render, API latency, cold scene open, ready-scene first click, repeated/warm clicks, p50/p95/p99/max and failures. Record CPU/RAM/OS/software versions, cache state, sample seed and peak RSS. Use >=100 diverse clicks as a proposed benchmark size, including cloud, roof, soil and farm. Count errors/timeouts rather than excluding them. 500 ms applies to rendering the full available measured curve on a ready scene; report cold data preparation separately.
- Profile CPU, disk, chunk decompression, network/IPC, Python overhead, coordinate transforms and browser rendering. Optimize biggest contributors first: local SSD-backed raw measurements, pixel-friendly layout, cached dataset handles, limited parallelism, one combined response, windowed reads, local tiles and chart reuse. Preserve source provenance and on-demand detection. No memoized answers keyed to judge inputs.
- If real profiling identifies expensive custom array processing, implement optional native Rust module engines/spectral-rs using PyO3 + Maturin, ndarray/rayon as appropriate. Candidate operations: fused quality mask/indices, SAM, temporal aggregation or area computations. Keep the scientific algorithm and API contract unchanged. Prefer borrowed contiguous input where safe, batched operations, avoid huge copies and release the Python interpreter lock around suitable native work. Bound threads; avoid oversubscribing Python, GDAL, BLAS and Rayon pools.
- Include transparent Python fallback and an explicit config for selecting engine. Add a benchmark against the same Python NumPy baseline with identical data/output; retain Rust only where it meets numerical equivalence and demonstrably improves real workload or memory. If Rust offers no measurable benefit, document and preserve the faster reliable implementation.
- Go worker is optional ONLY if profiling shows background retrieval concurrency or orchestration limits; use bounded worker pools and existing provider contract. Do not create an unnecessary gateway or claim Go makes a local spectral query faster. Leave it out if it adds risk.
- Ensure browser graph includes all actual measured bands, does not silently drop quality flags, and reports final paint after graph update. Measure both modes with no remote reads in click hot path.

TEST
- Rust cargo test/clippy and Python bindings tests if introduced. Compare native and Python outputs on numerical edge cases and real scenes within documented tolerance; confirm no change in valid masks, severity and metadata.
- Run a before/after real-data benchmark with the same input and hardware. Record raw benchmark files, p95/max, error count, memory and exact commands. If max >=500 ms or failures occur, diagnose and fix, or explicitly record unmet official requirement.
- Browser end-to-end regression; data prep and parallel searches should not make ready-scene clicks unresponsive. Stress test repeated random clicking and process memory on a 16 GB-class target if available.
- Commit performance changes supported by evidence (do not claim synthetic speedups):
perf: optimize and benchmark spectral query pipeline
```

## Prompt 10 — Run official quantitative evaluation

```text
Implement Phase 10 only. Read orbital-data-integrity and phase-verification. Put metrics/comparators in services/api/app/evaluation, use versioned configs/manifests and keep reproducible lightweight evidence under benchmarks/ or docs/evaluation. Execute the predeclared evaluation protocol on real held-out historical data, staying independent of unknown judge inputs. Use frozen development parameters and fixed/logged seeds. Do not tune against held-out results, label a source-quality mask as independent ground truth, or fabricate metrics.

Implement/run a reproducible evaluation CLI: make eval INPUT=<real-scene-or-manifest> SEED=42 (or equivalent documented single command), with optional --protocol/--labels arguments for offline metrics when labels are available. CLI must run actual normalization and analysis on arbitrary supported judge input, output scene summary, quality and sampled spectra, and perform baseline comparisons where legitimate evaluation references exist. If judge labels are absent, report metrics as unavailable, still produce computed results. No dataset ID special cases.

Confounder validation:
- Use independent held-out masks/labels for clouds, shadows, bare soil and bright/industrial surfaces, as well as verified crop cases when available. Compare the fixed naive single-band threshold baseline to the full pipeline on identical labeled spatial extents and valid observation rules. Report per-class sample counts, FP counts, FPR, rejection % = 100*(FP_baseline-FP_improved)/FP_baseline (undefined if zero denominator), coverage, and sensitivity/recall for crop cases when available. Distinguish masked vs unknown vs actual negative; verify improved performance isn't achieved by simply excluding all pixels. Include confidence/limitations.
- Perform ablation: naive threshold; quality mask only; additional spectral/non-crop rejection; temporal filtering; full pipeline. Always use fixed settings and same evaluation samples, report observed differences.

Mission A reference comparison:
- Use the fixed RGB-only B04/B03/B02 baseline and physically motivated detector, with real multi-date events, matched footprints and observation dates, independent event labels/evidence where feasible. Calculate observed lead time (RGB detection date minus spectral detection date), report per-event outcomes, summary days, sample size and missed/censored/unknown cases. Do not invent an RGB date or claim confirmed early crop damage based solely on spectral proxy lead. If independent field evidence is insufficient, label the evaluation accordingly and report actual available observations honestly.
- Mission C methane IoU/F1 is an alternative for methane teams, not an additional mandatory condition for this chosen agriculture mission. Do not use methane data as ground truth for crop stress.

Latency:
- Re-run real browser click-to-full-curve latency using Phase 09 benchmark protocol and actual target hardware. Include random unknown pixels, both sensors when available, all available measured bands, valid/rejected classes, cold/warm distinctions and max. Assert strict <500 ms for every tested stage-style ready-scene click, and report errors plus failure count.
- Report actual API and browser timings separately and peak memory. Save raw results (JSON/CSV) with seed, configuration hash, scene IDs and commands; no fabricated numbers. Only derived lightweight evidence in Git, keep large raw inputs external and reproducible with manifests.

Deliver:
- Evaluation CLI, tests, fixed split manifests, config and results artifacts. EVAL_REPORT.md at repo root with actual measured numbers, baseline, delta, target-met status and unavailable evidence clearly identified. Include sample counts, negative results and one informative ablation.
- Document precise paths, source IDs, versions, relevant data sizes, split boundaries, how leakage was prevented, hardware and results. Keep the final report approximately one page, with detailed metrics in linked repo evidence files.
- Report any unmet requirement immediately and solve independent causes without changing frozen test-driven thresholds. Improvements inspired by failures must be designed and tuned on dev data and evaluated on a new untouched holdout; never repeatedly tune to the same blind evaluation.

TEST
- Unit-test all metric calculations including zero FP denominator, empty labels, missed event, lead time sign and denominator reconciliation. Integration-test evaluator on a real scene. Verify same seed/config yields same deterministic detections (latency may vary).
- Validate that a new local manifest works without special cases. Verify result files actually generated and contain the measured values. Run full regression suite and commit:
test: evaluate confounder rejection RGB lead time and latency
```

## Prompt 11 — Deployment and judge-stage reliability

```text
Implement Phase 11 only. Read phase-verification and design-system. Prepare reliable local run/deployment for the live stage, fix actual defects from tests and avoid adding large new features. Verify direct Overview, four routes, collapsed sidebar, observation/mode status, actual maps and local fonts in connected/disconnected workflows. Keep operational states neutral/blue. Update scripts/Makefile/Compose and CI only as needed.

- Provide working Docker Compose plus a native local fallback for commodity macOS ARM64/Linux. Document pinned versions, environment variables, install/run commands, local data volume, ports and resource limits. Ensure repeatable build and a clear health/readiness check.
- Supply a genuine preloaded reference scene manifest for the demo, with source IDs, dates, checksums and a reproducible retrieval command. Store large data outside Git and ensure availability locally on the demo machine. Cache required real raw datasets and runtime dependencies. Prepare a separate sample local dataset import path so judges can load unfamiliar sensor data. Never copy held-out judge input in advance or hardcode coordinates/answers.
- Test both operational modes: connected live AOI catalog search/download and disconnected local import/analysis of the real cached resources. For offline use, local basemap/scene extents, all scripts, packages, assets and report generation must work without third-party calls. Distinguish freshly queried data and cached observations.
- Reject invalid scenes cleanly. Test slow network, provider unavailable, token expiry, zero new observations, missing credentials, malicious/invalid manifest, corrupted data, partial coverage, all-cloud AOI, EMIT no coverage, no history and memory pressure. Show honest warnings and a safe real-data local fallback with user-visible source dates. Do not silently switch to different farm/date.
- Ensure stage examiner can click unknown clouds, bright rooftops and farmland, see raw curves, rejection and multi-date differences, export action brief and reproduce runtime analysis through CLI if browser fails.
- Verify public repository readiness: no secrets/large private data; necessary license notices and third-party attributions; reproducible data access; no copy-pasted unverified project, no fake demo. No external push or public repository creation without user's explicit instruction.
- Provide docs/demo.md with exact startup commands, source selection, short demo flow, mode-switch steps, failure recovery and what remains unverified.

TEST
- Run clean build from documented configuration (separate directory/container if possible), all unit/integration tests, full Playwright demo flow, real live provider smoke test, offline network-disallowed local scene import and click test. If platform cannot simulate a specific condition, record that limitation.
- Run evaluation CLI against a newly selected permissible nonjudge scene, confirm arbitrary pixels, report export, latency and memory. Recheck unsupported scene failures. Retest final <500 ms benchmark after any performance-affecting fix and regenerate evidence if necessary.
- Check git diff and no secrets/assets in staged files. Commit:
fix: harden demo ingestion and offline-ready scene workflows
```

## Prompt 12 — Final evaluation report, authentic Git history and freeze

```text
Implement Phase 12 only. Read phase-verification, AGENTS.md and the architecture/design specs. Complete the hackathon submission documentation using actual verified results from preceding phases. Verify design, four-page navigation, semantic severity palette, working live and local ingestion paths, direct Overview without auth, actual map/spectrum/report and documented visual/e2e evidence; include scientific and UI acceptance gaps honestly. Ensure no scientific or code changes slip in after commit freeze.

- Re-read the official SDG-01 rules plus global deliverable/anti-gaming requirements. Create a checklist mapping every mandatory requirement to actual code, screen, test and evidence. Include real-data provenance, full EMIT spectral range when available, Sentinel-2 sparse bands distinction, quality masks, temporal change, baseline rejection, agriculture RGB lead time, <500 ms browser maximum, district brief and unseen scene/coordinate reproducibility.
- Run final tests and actual real-data smoke/benchmark commands. Never report tests you cannot execute as passed. Check that all evaluation numbers are generated from current code/config and document any unmet constraints, absent EMIT coverage, missing field ground truth or dependency failure. No fake metrics or prewritten results.
- Complete the one-page EVAL_REPORT.md in repo root with track/team fields (leave unknown team details as explicit pending fields), repo URL/run command, dataset IDs/versions/files/sizes, exact train/dev/blind boundaries, seed, baseline comparison table with measured results and pass/fail/unknown, ablation and failure modes, actual hardware/peak memory/cold-start/latency, offline fallback readiness and single reproducible command.
- Add a concise README startup guide and docs/demo.md with clear demonstration sequence. Retain sources and license notices. Confirm no hardcoded answers, no judge-data leakage, no fabricated images/curves, no LLM in detection and no credentials or raw oversized data committed.
- Inspect Git log and ensure all phases correspond to meaningful existing changes and honest test records. Do not forge missing phases, change history or create cosmetic commits. Do not create a public remote, push, or reveal credentials without the user's explicit authorization.
- Freeze handling: record evaluated code commit SHA and agreed submission tag in EVAL_REPORT.md; any final documentation-only commit must contain no untested algorithm/config changes. A file cannot literally contain its own final Git commit hash, so record the evaluated code SHA in the report, create the final tag pointing to the final documentation commit when the user has confirmed submission readiness, and provide the exact final tagged SHA in the external submission record. If organizers insist on a different convention, flag it and follow their instruction. Verify the only delta from evaluated code is documentation/evidence. Do not change the frozen commit after submission.
- Do not freeze or state full compliance when official requirements remain unmet; report actual gaps in the final status. Resolve all independent issues before handing off.

Acceptance
- Fresh start and documented commands work, local and live modes correctly report data freshness, actual baseline metrics are reproducible, complete spectral curve benchmark passes or is truthfully marked unmet, all intended commits exist and the final report is present.
- Commit the final documentation as:
docs: complete SDG-01 evaluation and demo documentation
- Return a final audit table with each required deliverable, implemented status, test result, source/evidence, actual commit SHA and outstanding blockers. Stop before any unapproved public push.
```

---

## Quick recovery prompt (if a phase fails)

```text
Continue the current phase only. Read AGENTS.md, inspect git status and the failing test output, reproduce the problem, find the root cause, fix it and rerun the failing and relevant regression tests. If a provider or required real-data input is unavailable, record the actual error and implement/verify the genuine local fallback without generating fake imagery, curves, labels or metrics. Do not skip a required test to manufacture a pass, tweak blind thresholds, rewrite commits or advance to the next phase. Report what was changed, exact command output summary, remaining blockers and the commit SHA if this phase is ready.
```

## What to show on stage

1. Open a real Indian satellite scene and show source ID and acquisition date.
2. Search live for the latest available farm observations and show the honest job state. If the network is unavailable, demonstrate the genuine local dataset path with the original acquisition date.
3. Compare true RGB imagery with spectral stress results and show quality/confounder overlay.
4. Let judges choose arbitrary pixels inside the swath (crop, cloud, roof, bare soil). The raw available spectral curves, selected date, reference and rejection decisions update dynamically.
5. Switch actual historical dates and display physically computed changes.
6. Export the district action brief with area data and priority field-inspection zones.
7. Show measured rejection/lead-time/latency results, actual failed or uncertain cases, and the reproducible command.

## Priority if time is running out

The official rubric allocates 30 marks to authentic spectral physics, 25 to confounder rejection/validation, 20 to actionable intelligence, 15 to geospatial performance, and 10 to the Web GIS. Get genuine data, quality-aware physics, arbitrary-pixel inspection and reproducible validation working first. Defer Go, custom Rust, 3D graphics, complex login, farmers' messaging and optional weather/soil features if they threaten the core requirements.

**Scope decision:** Mission A is selected for the 24-hour MVP. Both ingestion modes feed one pipeline; EMIT is included to satisfy the dense-spectrum visualization as directly as possible, while Sentinel-2 supports temporal crop analysis. Full EMIT coverage, sufficient independent validation evidence and the strict latency benchmark must be verified on actual data and hardware. This guide does not claim an implemented or validated application.
