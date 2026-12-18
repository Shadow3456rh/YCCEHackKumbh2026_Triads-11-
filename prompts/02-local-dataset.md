# Phase 02 — Implement local dataset mode and unified scene registry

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
