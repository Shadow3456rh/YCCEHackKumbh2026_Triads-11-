"""Unit tests for pure-NumPy SLIC multi-spectral superpixel segmentation."""

from __future__ import annotations

import numpy as np
import pytest

from app.science.engine import WindowScienceResult
from app.science.indices import SpectralIndices
from app.science.masks import ConfounderMaskResult, ExclusionBit
from app.science.severity import SeverityResult
from app.science.superpixels import compute_superpixel_classification


def _make_fragmented_window(h: int = 48, w: int = 48) -> WindowScienceResult:
    rng = np.random.default_rng(42)
    # Left half healthy, right half severe stress, with noisy speckles scattered in both
    half = np.broadcast_to(np.arange(w)[None, :] < w // 2, (h, w))
    ndvi = np.where(half, 0.72, 0.25).astype(np.float32).copy()
    ndre = np.where(half, 0.50, 0.14).astype(np.float32).copy()
    ndmi = np.where(half, 0.34, -0.02).astype(np.float32).copy()
    sam = np.where(half, 0.04, 0.38).astype(np.float32).copy()
    score = np.where(half, 0.12, 0.80).astype(np.float32).copy()
    cat = np.where(half, 1, 4).astype(np.uint8).copy()

    # Inject 30 isolated random salt-and-pepper noise speckles on the healthy side
    noise_r = rng.integers(8, h - 2, size=30)
    noise_c = rng.integers(2, w // 2 - 2, size=30)
    score[noise_r, noise_c] = 0.85
    cat[noise_r, noise_c] = 4
    ndvi[noise_r, noise_c] = 0.22

    # Put a cloud block in top-left corner that MUST stay excluded (0)
    bitmask = np.zeros((h, w), dtype=np.uint16)
    bitmask[0:6, 0:6] = int(ExclusionBit.CLOUD)
    cat[0:6, 0:6] = 0
    score[0:6, 0:6] = np.nan
    valid = (bitmask & int(ExclusionBit.CLOUD)) == 0
    elig = valid.copy()
    z = np.zeros((h, w), dtype=np.float32)

    return WindowScienceResult(
        config_version="test",
        sensor="sentinel2",
        valid_band_mask=np.ones(12, dtype=bool),
        indices=SpectralIndices(
            ndvi=ndvi,
            ndre=ndre,
            ndmi=ndmi,
            ci_red_edge=z,
            bsi=z,
            red_edge_slope=z,
        ),
        sam_angle=sam,
        masks=ConfounderMaskResult(
            bitmask=bitmask,
            valid_observation_mask=valid,
            eligible_mask=elig,
            valid_coverage_pct=round(float(valid.mean() * 100.0), 2),
            eligible_coverage_pct=round(float(elig.mean() * 100.0), 2),
            reason_counts={"CLOUD_MASKED": 36},
        ),
        severity=SeverityResult(
            score=score,
            category_code=cat,
            category_counts={"unknown": 36, "healthy": 1000, "severe": 1268},
            ndvi_deficit=z,
            ndre_deficit=z,
            ndmi_deficit=z,
            sam_norm=z,
        ),
        naive_baseline_flagged=np.zeros((h, w), dtype=bool),
    )


@pytest.mark.unit
def test_superpixel_reduces_fragmentation_and_preserves_masks() -> None:
    win = _make_fragmented_window()
    res_a = compute_superpixel_classification(win, step_px=6, compactness=0.85, n_iter=5)
    res_b = compute_superpixel_classification(win, step_px=6, compactness=0.85, n_iter=5)

    # Deterministic
    assert np.array_equal(res_a.stress_category_sp, res_b.stress_category_sp)
    assert res_a.superpixel_count > 10
    assert res_a.superpixel_count < res_a.eligible_pixels

    # Cloud mask strictly preserved as 0 (unknown/excluded), never smeared!
    assert np.all(res_a.stress_category_sp[0:6, 0:6] == 0)
    assert np.all(res_a.labels[0:6, 0:6] == -1)

    # Fragmentation (horizontal + vertical class transitions) drops significantly
    orig_cat = win.severity.category_code
    orig_edges = int(
        (orig_cat[:, 1:] != orig_cat[:, :-1]).sum()
        + (orig_cat[1:, :] != orig_cat[:-1, :]).sum()
    )
    sp_cat = res_a.stress_category_sp
    sp_edges = int(
        (sp_cat[:, 1:] != sp_cat[:, :-1]).sum()
        + (sp_cat[1:, :] != sp_cat[:-1, :]).sum()
    )
    assert sp_edges < orig_edges
