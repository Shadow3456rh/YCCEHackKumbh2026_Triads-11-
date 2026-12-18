# SpectraEarth Requirements Traceability (`SDG-01` — Mission A)

This matrix maps the HackKumbh 2026 SDG-01 requirements (derived from `README.md`, `AGENTS.md`, `docs/architecture.md`, `docs/design-system.md`, and `prompts/00`–`12`) to planned implementation phases.

> **Document note:** No separate participant handbook PDF file is present in the workspace; `README.md`, `AGENTS.md`, and `prompts/00-foundation.md` serve as the in-repo specification sources.

| Requirement | Authoritative Contract | Planned Phase(s) | Status |
|---|---|---|---|
| Pure software monorepo (`apps/web`, `services/api`, `engines/spectral-rs`, `datasets/` excluded) | `docs/architecture.md`, `prompts/00` | Phase 00 | Implemented |
| Direct `/` Overview, 4 nav routes, Scientific Atlas palette/fonts, backend `/healthz` | `docs/design-system.md`, `prompts/00` | Phase 00 | Implemented (shell + honest empty states) |
| Live NASA EMIT L2A (`C2408750690-LPCLOUD`) & Sentinel-2 L2A (`sentinel-2-l2a`) catalog search & fetch | `AGENTS.md`, `prompts/01` | Phase 01 | Implemented |
| Safe local `.nc` / COG dataset import converging on canonical registry | `AGENTS.md`, `prompts/02` | Phase 02 | Implemented |
| Geolocation, GLT/CRS/affine alignment, scale/offset, NoData, nearest categorical masks | `AGENTS.md`, `prompts/03` | Phase 03 | Implemented |
| Quality-aware spectral physics (NDVI, NDRE, NDMI, SAM) & confounder rejection | `AGENTS.md`, `prompts/04` | Phase 04 | Implemented |
| Same-sensor multi-date temporal analysis & historical baseline comparison | `AGENTS.md`, `prompts/05` | Phase 05 | Implemented |
| On-demand `/api/v1/pixel` & real georeferenced RGB/stress/quality tiles | `docs/architecture.md`, `prompts/06` | Phase 06 | Implemented |
| Full interactive Scientific Atlas maps (MapLibre GL JS) & spectral plots (Plotly) | `docs/design-system.md`, `prompts/07` | Phase 07 | Implemented (Playwright E2E Chromium download canceled earlier) |
| District/farm zonal area aggregation & deterministic CSV/PDF export | `AGENTS.md`, `prompts/08` | Phase 08 | Implemented |
| `< 500 ms` click-to-curve render on ready scenes & bounded memory | `README.md`, `AGENTS.md`, `prompts/09` | Phase 09 | Implemented |
| Independent confounder FP reduction vs naive baseline & RGB lead-time evaluation | `AGENTS.md`, `prompts/10` | Phase 10 | Pending |
| Offline resilience, failure recovery, and cross-service reliability tests | `prompts/11` | Phase 11 | Pending |
| Submission freeze, reproducible `make eval`, and populated `EVAL_REPORT.md` | `AGENTS.md`, `prompts/12` | Phase 12 | Pending |
