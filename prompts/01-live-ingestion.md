# Phase 01 — Build live satellite discovery and retrieval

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
