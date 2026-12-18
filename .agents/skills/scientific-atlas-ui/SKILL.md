---
name: scientific-atlas-ui
description: Implement or review SpectraEarth Scientific Atlas frontend, shared layout, navigation, dashboard routes, real GIS maps, spectral plots, report UI, accessibility and visual regression tests.
---

# Scientific Atlas UI

Read repository `AGENTS.md`, `docs/design-system.md` and `docs/architecture.md`. These are the authoritative design and implementation contracts.

## Procedure

1. Identify the page and data contract. Inspect existing components/state and current phase. Use the existing backend typed schema and actual source data.
2. Implement reusable shell/component or route-specific content in the documented structure. Keep four global navigation links and direct Overview. Reuse shared AOI/source/scene/date selection, prevent stale cross-route/pixel responses and keep map state stable.
3. Apply semantic theme tokens: #F1F4F8, #FFFFFF, #DCE3EB, #2457D6, #142033. Font families Space Grotesk, Geist Sans, IBM Plex Mono. Use local licensed assets or honest fallback. Environmental severity is the only place for green/yellow/orange/red; neutral/blue operational states. Keep maps/charts dominant; border-based light UI, restrained animation.
4. Map, chart and metrics must use actual scene/analysis responses. First-load state shows working controls and unavailable values, no dummy maps/metrics. For excluded points show measured raw spectrum with reasons. Full available wavelengths, correct axes/units and data-quality gaps, explicit acquisition and source. No synthetic dense spectrum, stale result, or hallucinated report.
5. For each UI state support keyboard, focus, accessible names/labels, responsive sidebar, no overflow, reduced motion. Scope scripts to data work and avoid remounting chart/map for normal updates. Instrument real click-to-curve render.
6. Run frontend typecheck/lint/build and relevant component tests. Use browser/Playwright for real ready-scene and truthful empty/error states; check layout at 1440×900, 1280×800, 768×1024, 390×844 and inspect actual screenshots/console. Verify navigation, shared context, collapse, cancellation, legend and correct plot values. Verify local font behavior and core local workflow with network unavailable. If unavailable data prevents real visual verification, report limitation rather than generate fake science.
7. Report screenshots or observed visual checks, tests and any gaps through phase notes. Make only the phase's genuine commit following AGENTS.md.
