# Phase 10 — Run official quantitative evaluation

Implement Phase 10 only. Read orbital-data-integrity and phase-verification. Put metrics/comparators in services/api/app/evaluation, use versioned configs/manifests and keep reproducible lightweight evidence under benchmarks/ or docs/evaluation. Execute the predeclared evaluation protocol on real held-out historical data, staying independent of unknown judge inputs. Use frozen development parameters and fixed/logged seeds. Do not tune against held-out results, label a source-quality mask as independent ground truth, or fabricate metrics.

Implement/run a reproducible evaluation CLI: make eval INPUT=<real-scene-or-manifest> SEED=42 (or equivalent documented single command), with optional --protocol/--labels arguments for offline metrics when labels are available. CLI must run actual normalization and analysis on arbitrary supported judge input, output scene summary, quality and sampled spectra, and perform baseline comparisons where legitimate evaluation references exist. If judge labels are absent, report metrics as unavailable, still produce computed results. No dataset ID special cases.

Confounder validation:
- Use independent held-out masks/labels for clouds, shadows, bare soil and bright/industrial surfaces, as well as verified crop cases when available. Compare the fixed naive single-band threshold baseline to the full pipeline on identical labeled spatial extents and valid observation rules. Report per-class sample counts, FP counts, FPR, rejection % = 100*(FP_baseline-FP_improved)/FP_baseline (undefined if zero denominator), coverage, and sensitivity/recall for crop cases when available. Distinguish masked vs unknown vs actual negative; verify improved performance isn't achieved by simply excluding all pixels. Include confidence/limitations.
- Perform ablation: naive threshold; quality mask only; additional spectral/non-crop rejection; temporal filtering; full pipeline. Always use fixed settings and same evaluation samples, report observed differences.

Mission A reference comparison:
- Use the fixed RGB-only B04/B03/B02 baseline and physically motivated detector, with real multi-date events, matched footprints and observation dates, independent event labels/evidence where feasible. Calculate observed lead time (RGB detection date minus spectral detection date), report per-event outcomes, summary days, sample size and missed/censored/unknown cases. Do not invent an RGB date or claim confirmed early crop damage based solely on spectral proxy lead. If independent field evidence is insufficient, label the evaluation accordingly and report actual available observations honestly.
- Mission C methane IoU/F1 is an alternative for methane teams, not an additional mandatory condition for this chosen agriculture mission. Do not use methane data as ground truth for crop stress.

Latency:
- Re-run real browser click-to-full-curve latency using Phase 09 benchmark protocol and actual target hardware. Include random unknown pixels, both sensors when available, all available measured bands, valid/rejected classes, cold/warm distinctions and max. Assert strict <500 ms for every tested stage-style ready-scene click, and report errors plus failure count.
- Report actual API and browser timings separately and peak memory. Save raw results (JSON/CSV) with seed, configuration hash, scene IDs and commands; no fabricated numbers. Only derived lightweight evidence in Git, keep large raw inputs external and reproducible with manifests.

Deliver:
- Evaluation CLI, tests, fixed split manifests, config and results artifacts. EVAL_REPORT.md at repo root with actual measured numbers, baseline, delta, target-met status and unavailable evidence clearly identified. Include sample counts, negative results and one informative ablation.
- Document precise paths, source IDs, versions, relevant data sizes, split boundaries, how leakage was prevented, hardware and results. Keep the final report approximately one page, with detailed metrics in linked repo evidence files.
- Report any unmet requirement immediately and solve independent causes without changing frozen test-driven thresholds. Improvements inspired by failures must be designed and tuned on dev data and evaluated on a new untouched holdout; never repeatedly tune to the same blind evaluation.

TEST
- Unit-test all metric calculations including zero FP denominator, empty labels, missed event, lead time sign and denominator reconciliation. Integration-test evaluator on a real scene. Verify same seed/config yields same deterministic detections (latency may vary).
- Validate that a new local manifest works without special cases. Verify result files actually generated and contain the measured values. Run full regression suite and commit:
test: evaluate confounder rejection RGB lead time and latency
