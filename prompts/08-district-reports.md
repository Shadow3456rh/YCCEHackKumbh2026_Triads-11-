# Phase 08 — District-level impact intelligence and export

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
