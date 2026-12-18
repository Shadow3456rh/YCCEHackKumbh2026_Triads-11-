---
name: phase-verification
description: Execute a SpectraEarth implementation milestone with autonomous testing, debugging, evidence logging, regression checks, latency benchmarks, genuine Git commits and final hackathon compliance.
---

# Phase verification

Read `AGENTS.md`, `docs/architecture.md`, current phase prompt and existing phase notes. Capture git status; preserve unrelated changes.

1. Confirm scope and the milestone's acceptance criteria. Implement code and tests as one coherent change. Choose meaningful test assertions for real behavior; do not skip regressions or prematurely add future features.
2. Run the actual documented commands (Makefile or equivalents), inspect real failures, fix the cause and rerun. Separate deterministic tests from genuine data integration, real live catalog smoke and Playwright tests. Report actual counts/exit results, unavailable dependencies and explicit NOT RUN statuses. Never edit tests solely to conceal implementation faults or claim unrun tests passed.
3. When a benchmark is relevant, capture identical before/after inputs, machine/browser/software, seed, cold vs ready/warm state, p50/p95/p99/max/failure count and peak memory. Measure from actual map click through full actual-band chart rendering, not API-only. Keep raw results with scene IDs/config and do not invent performance gains. Run at least a proposed 100 diverse random loaded-scene clicks for final benchmark; the official limit is <500 ms per tested stage-style click.
4. For UI, verify visual layout/console and browser real-data workflows. For scientific code, verify independent actual source values, quality reasons and fair held-out evaluation without touching future judge inputs. For local mode, test with external access unavailable; show actual acquisition date.
5. Write concise `docs/phase-XX.md` with feature, code path, exact executed commands, outcomes, input provenance, benchmark/limitations and acceptance status. Review `git diff --check` and staged changes. Commit genuine completed milestone using prescribed message, no unrelated changes, fake timestamps, history rewriting, empty commits, public pushes or new remotes. If not complete, state blocker and avoid misrepresenting milestone.
6. At submission, ensure actual results and status in one-page `EVAL_REPORT.md`, reproducible command, live/local mode and arbitrary pixels/scenes, no fabricated overlays/answers, no leaked inputs, sources/licenses, and freeze tag only with confirmed readiness.
