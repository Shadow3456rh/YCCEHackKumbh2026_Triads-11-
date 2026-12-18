# SpectraEarth Evaluation Protocol (`1.0.0-frozen`)

## 1. Purpose & Non-Claims

This protocol defines deterministic, leakage-free evaluation rules for SDG-01 Mission A (agricultural stress) prior to blind/held-out testing in Phase 10.
- The `0–100` severity score is an **interpretable multi-indicator stress index** combining calibrated declines in `NDRE`, `NDMI`, `NDVI`, `SAM` anomaly, and consecutive persistence. **It is not a calibrated probability, nutrient concentration, or verified yield-loss forecast.**
- Detection lead in spectral proxy indicators alone is not proof of real-world crop damage prevention without independent field validation.

## 2. Disjoint Splits & Leakage Prevention

Split assignments live in [`manifests/splits.json`](../manifests/splits.json) with fixed `seed = 42`:
- **`dev` split:** Nagpur–Wardha (`[78.90, 21.05, 78.93, 21.08]`, `2025-11-01` to `2026-01-20`). Used exclusively for reference checks, parameter freezing, and diagnostic smoke runs.
- **`held_out` split:** Disjoint geographic regions in Punjab (`Ludhiana / Doaba`) and Madhya Pradesh (`Indore / Malwa`), marked `read_only_blind: true`.
- **Guards:**
  1. `assert_dev_only_scenes()` rejects any `held_out` scene ID from entering reference fitting or dev diagnostics.
  2. Causal historical references at observation time `t` use strictly past valid observations (`k < t` within `120` days, requiring `>= 2` valid past observations; otherwise marked `insufficient_history`).
  3. Evaluation labels are never passed as input features to the detector or confounder masks.

## 3. Comparators & Event Definitions

All comparators execute on the **identical spatial footprint, acquisition timestamps, and quality masks**:
1. **Confounder False-Positive Baseline (`single_band_red_threshold_v1`):** Flags `B04 >= 0.12` (or EMIT red window) across valid observations without bright-roof/bare-soil filtering.
2. **RGB-Only Lead-Time Baseline (`rgb_exg_anomaly_v1`):** Computes calibrated Excess Green `ExG = 2*G - R - B` (`B03`, `B04`, `B02`). Flags anomaly when causal `ref_ExG >= 0.03` and `ExG_t - ref_ExG <= -0.04` for `2` consecutive valid observations.
3. **Spectral Stress Event:** Flags when `severity_0_100 >= 35.0` on eligible land pixels for `2` consecutive valid observations (excluding clouds, shadows, water, snow/ice, bright roofs, bare soil, and harvest-like drops `delta_ndvi <= -0.35` with `BSI >= 0.05` flagged as ambiguous).

## 4. Lead-Time Metric & Missing Cases

For each tracked field/pixel event:
$$\text{Lead Time (days)} = \text{RGB Alert Date} - \text{Spectral Alert Date}$$
- Positive lead: spectral engine alerted earlier than RGB-only baseline.
- Negative lead: RGB baseline alerted earlier.
- Unmatched outcomes are reported separately as `spectral_only_rgb_censored`, `rgb_only_spectral_missed`, `both_missed`, and `insufficient_history`.

## 5. Currently Absent Ground Truth

No external field-scouted stress dates, verified crop-type boundaries, or independent held-out confounder polygons are currently present in the repository; all reports must state this limitation explicitly.
