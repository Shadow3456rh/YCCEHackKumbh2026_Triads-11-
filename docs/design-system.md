# SpectraEarth Scientific Atlas — UI specification

This is the product and visual specification for the SDG-01 agriculture mission. Build a functional Web GIS backed by real orbital data. The dashboard must remain scientifically credible even when no data are available.

## 1. Global shell

Open `/` directly into **Overview**. No marketing landing page, authentication, sign-up, onboarding wizard or splash screen.

Persistent desktop shell:
- Left sidebar: approximately 232 px expanded, 64 px collapsed; product wordmark and simple orbital/geospatial mark at the top. Toggle with an accessible labeled button; persist the user's preference locally if helpful; collapsed icons retain tooltips and accessible names.
- Exactly four primary navigation items, in this order.

| Nav item | Route | Purpose |
|---|---|---|
| Overview | `/` | Region status, observation coverage, actual preview maps, summary and recent trends |
| Data Explorer | `/explorer` | Live catalog search and local dataset import; map, scene selection, processing status and layer controls |
| Spectral Microscope | `/microscope` | Inspect arbitrary pixels with measured curves, quality flags, reference and history |
| District Reports | `/reports` | District/farm areas, stress distribution, inspection priorities and PDF/CSV export |

- Place a compact satellite-source information section beneath navigation or at the bottom. Show Sentinel-2 L2A and NASA EMIT L2A, actual connection/catalog/coverage states where known and acquisition freshness. In collapsed mode use accessible compact source affordance; no fake "connected" badge.
- Top header: page title/context on the left, current region/AOI selection, source/active scene or sensor and actual observation-date control on the right as space permits. Include live/local mode context and an explicit refresh/search action where appropriate; show ready/processing/error status in text. Keep context consistent across routes.
- Prefer 60–64 px header, 20–24 px main padding on wide screens, 12–16 px gaps, a consistent 4/8 px spacing scale. Use a fluid layout, bounded readable side panels and no unnecessary page chrome.
- At medium widths collapse the sidebar and allow controls to wrap. On narrow screens use a keyboard-accessible drawer containing the same four routes, full-width panels, an accessible region/date control group and a useful map with explicit height. No horizontal page overflow. Keep map and inspector scroll boundaries predictable.
- Shared region, selected scene/date, layer state, selected pixel and live/local mode persist across relevant routes, with safe URL state for shareable non-secret scene/coordinate context if needed. Reset incompatible date/pixel selection when scene or sensor changes.

## 2. Scientific Atlas theme

| Token | Hex | Usage |
|---|---|---|
| Main background | #F1F4F8 | App canvas |
| Surface | #FFFFFF | Sidebar, header, cards, panels |
| Border | #DCE3EB | Dividers and subtle outlines |
| Primary | #2457D6 | Actions, active navigation, focus, selected controls |
| Text | #142033 | Primary text and headings |

Use neutral slate for secondary text, muted UI controls, unavailable data and error/status text. Use the accent sparingly. Green, yellow, orange and red appear **exclusively for meaningful environmental severity indicators** (including matching legends and scientific charts/maps). No green connected/success indicator, red generic error banner or amber generic pending badge; express operational status using neutral text/icons or blue accent. Use line/pattern/labels and accessible contrast so color never carries severity alone. Sample severity colors for legible scientific layers may be #2E7D32, #D6A600, #DD751E and #B83232; define and document their category thresholds in science config, keep unknown/NoData distinct in neutral gray/hatching, and use text/outline contrast where light colors have inadequate contrast. Keep severity maps visible against real imagery.

Use subtle 1 px borders, 8–12 px corner radii, minimal shadows, restrained hover/focus transitions (roughly 120–180 ms, honor reduced motion), outline icons with accessible labels. Avoid decorative gradients, glass effects, oversized marketing headings, decorative art and redundant badges. Satellite imagery and charts are the focus.

## 3. Typography

- **Space Grotesk** — page headings, section headings and prominent headlines (typically 20–28 px page title, 16–18 px section title).
- **Geist Sans** — navigation, copy, button text, labels and general interface; typically 13–15 px body.
- **IBM Plex Mono** — coordinates, acquisition timestamps when shown as measurements, wavelengths, reflectance values, scientific units, numeric metrics and tabular statistics. Prefer tabular numerals.
- Load pinned local font files or legally available bundled equivalents of these exact families so operational UI works offline; preserve font licenses. If retrieval is temporarily unavailable, use explicit local fallbacks and report the missing font rather than introducing a runtime CDN dependency. No external font requests required for offline mode.

Recommended CSS custom properties and semantic Tailwind mappings:

```css
:root {
  --atlas-background: #F1F4F8;
  --atlas-surface: #FFFFFF;
  --atlas-border: #DCE3EB;
  --atlas-primary: #2457D6;
  --atlas-text: #142033;
  --atlas-muted: #526174;
  --atlas-radius: 10px;
  --atlas-severity-healthy: #2E7D32;
  --atlas-severity-mild: #D6A600;
  --atlas-severity-moderate: #DD751E;
  --atlas-severity-severe: #B83232;
  --atlas-no-data: #9BA8B7;
}
```

Centralize font tokens and color tokens. Use semantic tokens in components instead of repeating inline hex values. Severity colors must not appear in shared button, alert or status styles.

## 4. Page layouts

### Overview

- Open directly here. Header names actual selected region or “Select a region”. Observation controls can initiate real discovery or navigate to Data Explorer.
- Compact observation strip with current source, actual acquisition date, valid-coverage information, age and last successful check.
- Four summary metrics when valid results exist: analyzed agricultural area (ha), potential stress area (ha), severe area (ha), usable observation coverage (%). Include denominator/context. When absent use explicit “Not analyzed” or em dash with explanation, never zero/invented values.
- Main content: dominant linked map card (true RGB and computed stress/quality layer toggles) and narrower region validation/status or stress distribution card. Show actual coverage bounds, legend and selected farm/district outline. On narrow screens stack naturally.
- Secondary content: real observation timeline and recent/selected scenes; compact call to explore spectral detail. No fake dashboard metrics or dummy graphs.

### Data Explorer

- Compact real controls for Live Satellite and Local Dataset modes. Live allows drawing/selecting AOI, source, date range and search; presents source scene ID, time, cloud metadata and coverage. Local permits valid .nc/COG manifest/directory or approved upload and shows import/normalization decisions.
- Dominant map with scene footprints, actual raster tiles and layer toggles (RGB, stress, quality). Footprints are derived from source metadata. Synchronized RGB versus spectral comparison using a split panel or swipe control. Always include legend and data source.
- Scene selection panel with real acquisition date, sensor, local/remote availability, job progress/status, and explicit freshness. Give actionable error help and no auto-switch to a different region/date.
- Opening a ready scene or clicking a selected pixel makes the same context available in Spectral Microscope.

### Spectral Microscope

- Header shows source, scene, region and observation date. Main workspace uses dominant map and a 380–440 px inspector or adaptable split panel; map remains usable on smaller screens. Allow resizable panels if it adds value without hurting performance.
- Inspection triggered by any covered pixel, including roof/cloud/soil. Show coordinate readout, sensor, spatial resolution, acquisition date, validity/mask reason and requested observation.
- Reflectance-versus-wavelength chart with measured wavelengths on x-axis in nm, calibrated reflectance (unitless) on y-axis, quality flags/gaps, optional comparable reference and historical trace. Use blue/neutral and distinct dash/marker styles for non-severity series. Show all available actual measured values; do not synthesize a dense curve from sparse Sentinel-2 bands. Label unavailable EMIT coverage and differing dates/resolutions. Keep graph axes, hover readouts and legends legible.
- Index compact cards NDVI/NDRE/NDMI and relevant SAM/deltas if valid. Show stress severity from actual engine and contributing indicators; display unknown or excluded state with raw available measurements and reasons. Keep uncertainty/limitations visible.
- History below map/chart where available, with real observation dates and missing observations indicated. Reuse existing chart instance, cancel stale requests and record browser click-to-curve render time for benchmarks. Operational latency label neutral/blue.

### District Reports

- Filter by actual selected district or user AOI and observation/date range; avoid calling an arbitrary AOI a district.
- Compact real metrics and area totals with explicit valid, excluded and unknown denominators, severity chart and trend. Show a map of computed priority inspection zones only.
- Clearly show data source, date, resolution, confidence/coverage, caveats and field-inspection recommendations.
- Export PDF/CSV from verified backend values and present loading, success or failure honestly. Do not invent report content to fill empty states.

## 5. State, accessibility and acceptance

- First launch without data remains usable: real region selection/search/import controls, neutral map reference context if available, clear “No scene selected”, metrics shown as unavailable. No generated satellite pictures, fake heatmaps, dummy pins, placeholder charts or random numerical demos.
- Distinct search, download, processing, ready, stale/no-new-observation, no-coverage, missing-credentials and failure states. Local mode available without provider login; NASA provider credentials are a data-access concern, not app authentication.
- Maintain usable keyboard focus, accessible form labels, tooltips for collapsed icons, landmarks, semantic headings, contrast, touch hit areas and reduced motion. Route state and selection should remain stable. Maintain readable map legend/color scale.
- Validate at desktop 1440×900, laptop 1280×800, tablet 768×1024 and mobile 390×844; inspect rendered screenshots, no overlap or page overflow. Check keyboard navigation and accessible names.
- Playwright must verify direct Overview route, exactly four navigation links, shared selection and route transitions, sidebar collapse/restore, actual live search when reachable, genuine local scene workflow, stale-response handling, true pixel values and report flow. Use isolated unit/component test data only; evidence screenshots and live E2E use genuine data or honest empty/error state.
- Verify fonts work with network disabled, no landing/auth/onboarding pages, severity colors used only for environmental measurements, loading/error states communicate actual outcomes, and the UI contains no mock scientific results. Test click-to-full-render including chart paint, not just HTTP timing.
