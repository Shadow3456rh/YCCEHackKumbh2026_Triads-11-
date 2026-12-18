# Phase 04 — Spectral analysis and confounder rejection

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
