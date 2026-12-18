# SpectraEarth — repository-wide agent instructions

## Objective and authoritative requirements

Implement HackKumbh 2026 SDG-01 (Orbital Planet Health Monitor), Mission A (agricultural stress), using actual satellite reflectance. Follow the supplied official participant handbook (global rules and pages 32–34) and SDG-01 sheet. If this guide conflicts with official requirements or the user's current directions, follow those requirements/directions and document the change.

Read before editing:
- `docs/architecture.md` for repository ownership, APIs, scene contracts and runtime.
- `docs/design-system.md` for the mandatory Scientific Atlas interface when touching UI.
- `docs/implementation-prompts.md` or the applicable individual phase prompt, `docs/requirements.md` after it has been created, and previous phase notes.
- Relevant project skills listed below. If a coding tool does not automatically load project skills, read the files directly.

Treat the current repository as the source of truth. Preserve existing work and adapt the suggested structure where a compatible one already exists. Do not rewrite a functioning codebase solely to match a folder template.

## Non-negotiable project behavior

- Both Live Satellite and Local Dataset modes feed the same registry, normalization and scientific calculation pipeline. Live means automatic discovery of new published scenes plus on-demand analysis; no continuous orbital video claim. Show acquisition time, ingestion time, scene age, source, coverage and honest unavailable states.
- Use genuine NASA EMIT L2A NetCDF and Sentinel-2 L2A COGs/quality layers over Indian regions. Expose raw available calibrated measured reflectance/wavelengths, scene geolocation, masks and provenance. Do not fill missing measurements, fabricate imagery, fake severity, hardcode geospatial detection pins or recognize judge inputs.
- Separate sensor-specific spectra and observation dates. Honor proper scale/offset, GLT/CRS/affine, NoData, nearest categorical resampling, reliable wavelengths and sensor resolution. Dense EMIT curves require actual coverage; Sentinel-2 has sparse discrete bands. Do not imply a 285-band Sentinel-2 curve.
- Build indices and quality-aware reference/temporal analysis on actual measurements. Show explainable confounder rejection (clouds/shadows, invalid wavelengths, bright roofs, bare soil, other inappropriate surfaces) while retaining raw available observations for rejected pixels. Do not claim exact nutrient concentrations, diseases or validated probabilities without evidence.
- The measured full available spectrum must render in under 500 ms on ready-scene clicks, including response/render. Local raw data caching and source-derived tiling are allowed; canned judge answers and fabricated benchmark results are prohibited. Preserve a genuine local/offline fallback with actual observation dates.
- Evaluate independently labeled confounders against fixed naive single-band threshold and compare spectral detection lead-time against an RGB-only B04/B03/B02 baseline. Separate dev/historical references from held-out inputs, fixed parameters/seeds, no blind tuning, record missed/unknown cases and ablation. Report missing independent labels honestly.
- LLM only for optional report wording based on computed values; deterministic offline report is the default. No LLM detector.
- No paid dependencies or external hardware required for core pipeline; use actual availability, license and quota information. Handle network/credential/coverage absence with a real-data fallback and precise state. Do not substitute fabricated data.
- Source data, secrets, auth tokens, credentials, private coordinates, massive datasets, build output and temporary artifacts remain outside Git unless explicitly appropriate. Keep checked-in reproducible manifests/configs and test evidence lightweight without secrets. Respect third-party licensing/attribution.

## Stack and component boundaries

Use Next.js + TypeScript + Tailwind/shadcn/ui, MapLibre GL JS and Plotly or a comparably accurate/fast chart; Python + FastAPI/Pydantic, rasterio/GDAL, xarray/rioxarray, NumPy/SciPy, earthaccess, PySTAC, planetary-computer, TiTiler; local COG, Zarr or mmap and SQLite. DuckDB spatial is optional when justified. Deploy with Docker Compose plus native development path. Keep Python native libraries as the baseline; optimize Rust/PyO3/Rayon only after profiling and verifying numerical equivalence. Go ingestion worker is optional after a demonstrated bottleneck; never add extra services solely for complexity.

Keep API routes thin, domain/scientific logic isolated, request/response types explicit, providers replaceable, state shared across dashboard routes and async job/cancellation status clear. Avoid unnecessary API hops, full-scene copies, event-loop blocking and unbounded downloads/threads. Work in the requested phase and implement only required dependencies.

## Scientific Atlas UI

Open directly at `/` Overview. No landing page, application authentication or onboarding. Exactly four global primary destinations: Overview, Data Explorer, Spectral Microscope, District Reports. Persistent collapsible sidebar with product mark and genuine satellite-source data; common header with contextual page info, region/AOI, selected observation/source and refresh controls.

Use exact theme colors #F1F4F8 main canvas, #FFFFFF surfaces, #DCE3EB borders, #2457D6 accent, #142033 text. Green/yellow/orange/red exclusively for environmental severity indicators; operational UI uses neutral/blue and accessible text/icons. Space Grotesk headings, Geist Sans body/interface, IBM Plex Mono coordinates/wavelengths/numerics. Prefer licensed bundled local fonts for offline operation. Minimal shadows, subtle borders, moderate rounding, outline icons, accessible typography/keyboard states, responsive layouts and restrained animations. No decorative graphics, excessive gradients, generic marketing panels or invented scientific content. Consult detailed page layouts and test criteria in the design spec.

## Project skills

| Situation | Read |
|---|---|
| Creating/editing frontend shell, pages, navigation, controls, maps/charts or visual QA | `.agents/skills/scientific-atlas-ui/SKILL.md` |
| Catalog, dataset import, geospatial processing, spectral science, evaluation or source provenance | `.agents/skills/orbital-data-integrity/SKILL.md` |
| Implementing a phase, testing, fixing failures, benchmarking, committing or final submission audit | `.agents/skills/phase-verification/SKILL.md` |

## Required phase workflow

1. Inspect current Git status, local instructions, previous phase notes, requirements and existing code. Do not discard user changes.
2. Implement only the requested phase with working code, useful docs and actual tests. If requirements are unclear, infer ordinary choices from the project contracts; ask only for genuinely blocking decisions/credentials. Keep optional services out of the critical path.
3. Execute relevant unit tests, integration tests, lint, typecheck, build, actual real-source smoke tests and E2E checks. Run existing regressions. Test science using known numerical assertions; synthetic arrays may appear only in isolated tests, never production. Separate external data checks from deterministic tests.
4. Diagnose failures yourself, fix and rerun. If a real technical dependency prevents a test, report NOT RUN/FAILED/blocked and actual reason; continue independent work. No weakening assertions, fake results, or substituting fabricated dataset. Don't treat an unrun test as passed.
5. Document `docs/phase-XX.md` with changed features, commands, pass/fail/skip counts, source IDs, runtime/latency/memory evidence where relevant, limitations and acceptance status. Preserve the exact test evidence needed for the final evaluation report; keep derived metadata lightweight.
6. Review `git diff --check`, `git status` and relevant staged diffs. Stage intended phase changes and actual tests, not unrelated edits. Create the requested meaningful local phase commit only when ready; if genuinely blocked, state the gap rather than asserting completeness. Do not invent empty commits, backdate, rewrite history, force-push or automatically push/create public remotes. Honor the user's existing Git author.
7. Finish with changed files, commands/results, limitations, commit SHA/message and next phase. Stop after the requested milestone.

## Final submission

The final evaluated code/config must support arbitrary unseen pixels/scenes in the approved formats and one reproducible evaluation command. Keep `EVAL_REPORT.md` at repo root with actual measured baseline, delta, target met status, provenance, split, seed, ablation, hardware, cold/warm browser timings, maximum and limitations. Keep an authentic local cached scene and a separate judge input import path. Do not freeze until the user confirms submission readiness; after the tagged submission commit, avoid code/config changes. Report evaluated-code SHA and final tag clearly; the external submission record can identify the final tagged SHA, since a commit file cannot literally include that commit's own hash.
