# SpectraEarth Evaluation Report

> **STATUS: TEMPLATE — PENDING (NO RESULTS MEASURED IN PHASE 00)**
>
> Per `AGENTS.md` and `prompts/00-foundation.md`, no metrics, timings, or baseline comparisons are claimed in Phase 00. This template will be populated strictly from measured outputs in Phases 09–12.

## 1. Summary & Target Status

- **Evaluated Commit SHA:** `TBD (Phase 12)`
- **Final Tag:** `TBD (Phase 12)`
- **Target — Click-to-Curve Render (< 500 ms on loaded scenes):** `NOT MEASURED`
- **Target — Confounder False-Positive Reduction vs Naive Single-Band Baseline:** `NOT MEASURED`
- **Target — Spectral Detection Lead-Time vs RGB-Only (B04/B03/B02) Baseline:** `NOT MEASURED`

## 2. Dataset Provenance, Split & Seed

- **Dev / Reference Scene IDs:** `TBD`
- **Held-Out Evaluation Scene IDs:** `TBD`
- **Independent Confounder / Stress Labels Source:** `TBD`
- **Fixed Random Seed:** `TBD (e.g., SEED=42)`
- **Reproducible Evaluation Command:** `TBD (make eval INPUT=... SEED=42)`

## 3. Quantitative Comparison & Ablation

| Variant | Confounder FP / FPR | Sensitivity / Coverage | Matched RGB Lead-Time | Notes |
|---|---|---|---|---|
| Naive single-band threshold | `TBD` | `TBD` | `N/A` | Baseline |
| RGB-only (B04/B03/B02) | `TBD` | `TBD` | `0 days (ref)` | Baseline |
| SpectraEarth full pipeline | `TBD` | `TBD` | `TBD` | Quality-aware + SAM + temporal |
| Ablation (without quality/confounder mask) | `TBD` | `TBD` | `TBD` | Ablation |

## 4. Browser Click-to-Curve Latency & Hardware

- **Hardware / OS / Browser:** `TBD`
- **Cold Preparation Time:** `TBD`
- **Warm Ready-Scene Click-to-Render (N >= 100 random clicks):**
  - `p50`: `TBD`
  - `p95`: `TBD`
  - `p99`: `TBD`
  - `max`: `TBD`
  - Failures: `TBD`

## 5. Known Limitations & Missed / Unknown Cases

- `TBD` — Record sensor coverage gaps, cloud-censored intervals, and label limitations honestly.
