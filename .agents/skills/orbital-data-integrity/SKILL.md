---
name: orbital-data-integrity
description: Build or review SDG-01 satellite acquisition, local dataset imports, metadata, georeferencing, masks, spectral physics, temporal detection, genuine validation, provenance and runtime pixel queries.
---

# Orbital data integrity

Read repository `AGENTS.md`, `docs/architecture.md`, official handbook and current phase/protocol. Work only in scope.

## Checklist

- Use actual Earthdata/`earthaccess` and Planetary Computer STAC with proper provider metadata and bounded access for EMIT L2A and Sentinel-2 L2A. Live and local paths generate identical canonical source records. Record real source item, product version, acquisition date, raw asset provenance, CRS/grid, scale/offset and quality. Do not reveal temporary signed URLs/credentials.
- Validate files and metadata, geometry, coverage and finite measurements before making scientific claims; handle NoData, actual sensor wavelengths, valid quality flags, SCL classes, EMIT GLT and nearest categorical resampling. A missing file/band/coverage is unknown/unavailable, not zero. Preserve actual measured spectra and distinguish calibrated reflectance from raw stored DN values.
- Confirm geometry and same-sensor temporal alignment. Do not merge different acquisition times/resolutions as simultaneous or fabricate intermediate spectral points. Display true sparse Sentinel-2 and dense EMIT only where actually available.
- Calculate appropriate indices, quality-aware spectral SAM and historical differences using actual measurements. Fix thresholds/reference/weights only on development data, apply historical crop/season constraints, expose reasons and uncertainty. Rejected surfaces can still display available raw measured curve. No LLM in core science.
- Before evaluation define independent labels, fixed naive single-band comparator, RGB-only baseline, temporal event definitions, dev vs held-out boundaries and fixed seed. Evaluate identical comparable samples, report per-class FP/FPR and rejection delta, sensitivity/coverage, matched RGB lead-time and missed/censored cases; do not tune on held-out data or treat a self-generated mask as ground truth. Note evidence uncertainty clearly.
- Cache raw real observations and derived tiles for arbitrary on-demand pixel work; avoid canned judge results. Verify real source values and geographic alignment on seeded diverse pixels. Unit-test numerical boundaries, masks, CRS, GLT, invalid values and missing data using isolated fixtures. Integration test genuine files and both modes; mark credential/coverage/network blockers honestly.
- Use <500 ms click-to-render requirement on loaded scenes as measured through browser; report cold prep separately. Keep memory bounded on commodity hardware. Add Rust only after profiling and parity tests.
