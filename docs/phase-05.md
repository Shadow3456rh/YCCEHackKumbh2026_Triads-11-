# Phase 05 — Temporal Stress Detection & Fair Evaluation Design (`feat: add temporal stress detection and fixed evaluation baselines`)

## Implemented Scope

- **Frozen Configs, Protocol & Disjoint Splits:**
  - Updated [`configs/science.json`](../configs/science.json) (`config_version: "0.5.0-dev-frozen"`) with frozen causal temporal parameters (`min_past_valid_observations=2`, `max_lookback_days=120`, `persistence_consecutive_obs=2`, `harvest_drop_ndvi_delta=-0.35`, `spectral_alert_severity_min=35.0`), `0–100` severity weights/cutoffs, and `rgb_exg_anomaly_v1` (`ExG = 2*G - R - B`, `delta_exg_threshold=-0.04`).
  - Created [`configs/evaluation_protocol.json`](../configs/evaluation_protocol.json) (`protocol_version: "1.0.0-frozen"`, `seed: 42`), [`manifests/splits.json`](../manifests/splits.json) (disjoint `dev` Nagpur–Wardha vs read-only blind `held_out` Punjab & MP), and [`docs/evaluation-protocol.md`](evaluation-protocol.md).
- **Temporal Science Engine (`services/api/app/science/temporal.py`):**
  - Enforces same-sensor and exact co-registration (`CRS`, `width`, `height`, `transform`), chronological sorting, strictly causal past-only reference (`k < t`), cloud/missing interval preservation without fake interpolation, harvest/phenology ambiguity flagging, consecutive persistence tracking, interpretable `0–100` severity scoring (`NaN` for excluded/insufficient-history), and `extract_pixel_timeline()`.
- **Fair Baselines & Evaluation Protocol (`services/api/app/evaluation/`):**
  - [`baselines.py`](../services/api/app/evaluation/baselines.py): `compute_rgb_exg()` and `detect_rgb_anomaly()` evaluated on identical spatial footprints, dates, and quality masks.
  - [`protocol.py`](../services/api/app/evaluation/protocol.py): `assert_dev_only_scenes()` (`DataLeakageError` blocking `held_out` scenes), `compute_lead_time()` (`rgb_alert_date - spectral_alert_date` in days, separating matched, spectral-only/RGB-censored, RGB-only/spectral-missed, both-missed, and insufficient-history), and deterministic `evaluate_dev_series()`.
- **CLI:** Added [`scripts/run_temporal_eval.py`](../scripts/run_temporal_eval.py).

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API & scripts lint | `services/api/.venv/Scripts/ruff.exe check services/api scripts` | **PASS** | 0 errors |
| Deterministic unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 37 passed, 0 failed (includes `test_temporal_evaluation.py`: sorting, co-registration/cross-sensor errors, strict no-future-leakage, cloud gap & persistence, harvest ambiguity, `held_out` leakage rejection, deterministic `seed=42`, lead-time sign `+10`/`-5`/censored/missed) |
| Real multi-date dev CLI eval | `services/api/.venv/Scripts/python.exe scripts/run_temporal_eval.py --sensor sentinel2 --stride 4 --seed 42` | **PASS** | Evaluated 3 real co-located Nagpur–Wardha `T44QKJ` scenes (`2026-01-10`, `2026-01-12`, `2026-01-15`; cadence `[1.99, 3.01]` days) |
| Real-data & dev integration suite | `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_local_real_scene.py services/api/tests/integration/test_normalization_real.py services/api/tests/integration/test_science_real_scene.py services/api/tests/integration/test_temporal_real_dev.py -v -s` | **PASS** | 5 passed, 0 failed |
| Frontend regression | `npm --prefix apps/web run typecheck && lint && test && build` | **PASS** | 0 TS/ESLint errors, 3/3 Vitest specs passed, `next build` succeeded |

## Real Multi-Date Dev Observation Summary (Nagpur–Wardha `T44QKJ`, `seed=42`)

- **Dates (`168 × 158 = 26,544` px, `20 m` `EPSG:32644`):**
  1. `2026-01-10T05:22:11Z` (`S2C`): `valid=100%`, `eligible=99.0%` (`4` bright roof, `261` bare soil), `insufficient_history=26,544`, `naive_red_flagged=718`.
  2. `2026-01-12T05:10:59Z` (`S2B`): `valid=100%`, `eligible=98.84%` (`308` bare soil), `insufficient_history=26,544`, `naive_red_flagged=1,630`.
  3. `2026-01-15T05:20:49Z` (`S2B`): `valid=100%`, `eligible=98.92%` (`3` bright roof, `284` bare soil), `insufficient_history=323`, `spectral_alert_pixels=346`, `rgb_alert_pixels=0`, `naive_red_flagged=1,205`.
- **Lead-time status over 5-day 3-date dev window (`stride=4`):** `both_missed: 1,661`, `insufficient_history: 19`, `matched_lead: 0` (expected because `2026-01-15` is the first step with `>= 2` causal past observations, whereas `persistence=2` requires at least 2 consecutive post-baseline steps — 4+ dates spanning a real stress onset event are needed in Phase 10).

## Limitations & Absent Ground Truth

- **No in-situ field ground truth:** External field-scouted crop stress start/end dates, verified crop-type polygons, and independent manual confounder polygon labels are currently absent and must be documented honestly (never generated from the detector's own masks).
- **Short 3-date dev span (5 days):** Demonstrates causal reference construction, cloud/confounder filtering, and single-step spectral alerts without RGB false triggers; multi-week historical dev/held-out sequences will be evaluated in Phase 10.

## Acceptance Status

- **Phase 05 Temporal Stress Detection & Fixed Evaluation Baselines:** **Accepted**. Ready for Phase 06 (`prompts/06-pixel-api-tiles.md`).
