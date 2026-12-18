# Phase 11 — Deployment and judge-stage reliability

Implement Phase 11 only. Read phase-verification and design-system. Prepare reliable local run/deployment for the live stage, fix actual defects from tests and avoid adding large new features. Verify direct Overview, four routes, collapsed sidebar, observation/mode status, actual maps and local fonts in connected/disconnected workflows. Keep operational states neutral/blue. Update scripts/Makefile/Compose and CI only as needed.

- Provide working Docker Compose plus a native local fallback for commodity macOS ARM64/Linux. Document pinned versions, environment variables, install/run commands, local data volume, ports and resource limits. Ensure repeatable build and a clear health/readiness check.
- Supply a genuine preloaded reference scene manifest for the demo, with source IDs, dates, checksums and a reproducible retrieval command. Store large data outside Git and ensure availability locally on the demo machine. Cache required real raw datasets and runtime dependencies. Prepare a separate sample local dataset import path so judges can load unfamiliar sensor data. Never copy held-out judge input in advance or hardcode coordinates/answers.
- Test both operational modes: connected live AOI catalog search/download and disconnected local import/analysis of the real cached resources. For offline use, local basemap/scene extents, all scripts, packages, assets and report generation must work without third-party calls. Distinguish freshly queried data and cached observations.
- Reject invalid scenes cleanly. Test slow network, provider unavailable, token expiry, zero new observations, missing credentials, malicious/invalid manifest, corrupted data, partial coverage, all-cloud AOI, EMIT no coverage, no history and memory pressure. Show honest warnings and a safe real-data local fallback with user-visible source dates. Do not silently switch to different farm/date.
- Ensure stage examiner can click unknown clouds, bright rooftops and farmland, see raw curves, rejection and multi-date differences, export action brief and reproduce runtime analysis through CLI if browser fails.
- Verify public repository readiness: no secrets/large private data; necessary license notices and third-party attributions; reproducible data access; no copy-pasted unverified project, no fake demo. No external push or public repository creation without user's explicit instruction.
- Provide docs/demo.md with exact startup commands, source selection, short demo flow, mode-switch steps, failure recovery and what remains unverified.

TEST
- Run clean build from documented configuration (separate directory/container if possible), all unit/integration tests, full Playwright demo flow, real live provider smoke test, offline network-disallowed local scene import and click test. If platform cannot simulate a specific condition, record that limitation.
- Run evaluation CLI against a newly selected permissible nonjudge scene, confirm arbitrary pixels, report export, latency and memory. Recheck unsupported scene failures. Retest final <500 ms benchmark after any performance-affecting fix and regenerate evidence if necessary.
- Check git diff and no secrets/assets in staged files. Commit:
fix: harden demo ingestion and offline-ready scene workflows
