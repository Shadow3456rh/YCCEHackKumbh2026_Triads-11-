# Phase 03 — Normalize satellite data and create spatially correct cubes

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
