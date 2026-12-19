"""Deterministic unit tests for the multi-pass ML comparison ensemble math."""

from __future__ import annotations

import numpy as np

from app.science.compare_ml import (
    _compute_transition_metrics,
    _cosine_spectral_similarity,
    _hist_density,
    _jsd_norm,
    _ks_stat,
    _pair_divergence,
    _robust_mad,
    _wasserstein_1d_norm,
)


def test_identical_distributions_zero_divergence() -> None:
    vals = np.linspace(10.0, 60.0, 500, dtype=np.float32)
    h = _hist_density(vals)
    assert np.isclose(h.sum(), 1.0)
    assert _wasserstein_1d_norm(h, h) == 0.0
    assert _jsd_norm(h, h) < 1e-12
    assert _ks_stat(h, h) == 0.0


def test_disjoint_distributions_high_divergence() -> None:
    low = _hist_density(np.full(200, 2.0, dtype=np.float32))
    high = _hist_density(np.full(200, 98.0, dtype=np.float32))
    assert _wasserstein_1d_norm(low, high) > 0.90
    assert _jsd_norm(low, high) > 0.99
    assert _ks_stat(low, high) == 1.0


def test_moderate_shift_ordered_between_identical_and_disjoint() -> None:
    base = _hist_density(np.linspace(10.0, 40.0, 400, dtype=np.float32))
    mid = _hist_density(np.linspace(25.0, 55.0, 400, dtype=np.float32))
    far = _hist_density(np.linspace(70.0, 99.0, 400, dtype=np.float32))
    assert 0.0 < _wasserstein_1d_norm(base, mid) < _wasserstein_1d_norm(base, far)
    assert 0.0 < _jsd_norm(base, mid) < _jsd_norm(base, far)
    assert 0.0 < _ks_stat(base, mid) <= _ks_stat(base, far)


def test_empty_histogram_and_mad_safe() -> None:
    empty = np.empty(0, dtype=np.float32)
    assert _hist_density(empty).sum() == 0.0
    assert _robust_mad(empty) == 0.0


def test_pair_divergence_and_cosine_similarity() -> None:
    rng = np.random.default_rng(7)
    a_vals = np.clip(rng.normal(25.0, 6.0, 300), 0.0, 100.0).astype(np.float32)
    b_vals = np.clip(rng.normal(55.0, 8.0, 300), 0.0, 100.0).astype(np.float32)
    summary_a = {
        "hist": _hist_density(a_vals),
        "features": {
            "ndvi": np.full(100, 0.72, dtype=np.float32),
            "ndre": np.full(100, 0.48, dtype=np.float32),
            "ndmi": np.full(100, 0.30, dtype=np.float32),
            "sam": np.full(100, 0.05, dtype=np.float32),
        },
    }
    summary_b = {
        "hist": _hist_density(b_vals),
        "features": {
            "ndvi": np.full(100, 0.40, dtype=np.float32),
            "ndre": np.full(100, 0.25, dtype=np.float32),
            "ndmi": np.full(100, 0.05, dtype=np.float32),
            "sam": np.full(100, 0.16, dtype=np.float32),
        },
    }
    ensemble, sub, deltas = _pair_divergence(summary_a, summary_b)
    assert 0.25 < ensemble <= 1.0
    assert set(sub.keys()) == {"emd", "jsd", "ks", "mahal"}
    assert len(deltas) == 4
    ndvi_delta = next(d for d in deltas if d.feature == "ndvi")
    assert ndvi_delta.delta is not None and ndvi_delta.delta < -0.25
    assert ndvi_delta.robust_z_shift is not None and ndvi_delta.robust_z_shift > 3.0
    assert _cosine_spectral_similarity(summary_a, summary_a) == 100.0
    assert 70.0 < _cosine_spectral_similarity(summary_a, summary_b) < 100.0


def test_transition_metrics_coregistered() -> None:
    elig = np.ones((10, 10), dtype=bool)
    first = np.full((10, 10), 20.0, dtype=np.float32)
    last = first.copy()
    last[:4, :] = 75.0  # 40% worsened & newly severe
    last[4:6, :] = 10.0  # 20% improved
    # remaining 40% unchanged (stable)
    tr = _compute_transition_metrics(first, elig, last, elig)
    assert tr is not None
    assert tr.matched_pixels == 100
    assert tr.worsened_pct == 40.0
    assert tr.newly_severe_pct == 40.0
    assert tr.improved_pct == 20.0
    assert tr.stable_pct == 40.0
    assert tr.rmse_severity_0_100 > 25.0
