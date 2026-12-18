# Phase 00 — Bootstrap the project and establish engineering rules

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
