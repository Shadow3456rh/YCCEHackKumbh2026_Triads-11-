"""Unit tests for cloud mask analytics, NumPy ML risk prediction, K-Means++ clustering, and parallel downloads."""

from __future__ import annotations

import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from affine import Affine

from app.config import Settings
from app.providers.sentinel2 import SENTINEL2_REQUIRED_BANDS, Sentinel2Provider
from app.schemas.scenes import AOIInput
from app.science.engine import WindowScienceResult
from app.science.indices import SpectralIndices
from app.science.masks import ConfounderMaskResult, ExclusionBit
from app.science.ml_model import compute_cloud_mask_summary, run_scene_intelligence
from app.science.severity import SeverityResult


def _make_fake_window(
    h: int = 24,
    w: int = 24,
    *,
    with_red_edge: bool = True,
) -> tuple[WindowScienceResult, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(7)
    ndvi = rng.uniform(0.65, 0.85, size=(h, w)).astype(np.float32)
    ndre = (
        rng.uniform(0.45, 0.65, size=(h, w)).astype(np.float32)
        if with_red_edge
        else np.full((h, w), np.nan, dtype=np.float32)
    )
    ndmi = rng.uniform(0.25, 0.45, size=(h, w)).astype(np.float32)
    sam = rng.uniform(0.02, 0.08, size=(h, w)).astype(np.float32)
    score = rng.uniform(0.05, 0.22, size=(h, w)).astype(np.float32)
    cat = np.ones((h, w), dtype=np.uint8)

    # Plant a distinct stressed crop block in bottom-right corner
    ndvi[12:22, 12:22] = rng.uniform(0.20, 0.35, size=(10, 10)).astype(np.float32)
    if with_red_edge:
        ndre[12:22, 12:22] = rng.uniform(0.12, 0.22, size=(10, 10)).astype(np.float32)
    ndmi[12:22, 12:22] = rng.uniform(-0.10, 0.05, size=(10, 10)).astype(np.float32)
    sam[12:22, 12:22] = rng.uniform(0.25, 0.45, size=(10, 10)).astype(np.float32)
    score[12:22, 12:22] = rng.uniform(0.65, 0.88, size=(10, 10)).astype(np.float32)
    cat[12:22, 12:22] = 4

    bitmask = np.zeros((h, w), dtype=np.uint16)
    bitmask[0:4, 0:6] = int(ExclusionBit.CLOUD)
    bitmask[0:4, 6:10] = int(ExclusionBit.SHADOW)
    bitmask[0:2, 10:14] = int(ExclusionBit.BARE_SOIL)

    valid_obs = (bitmask & (int(ExclusionBit.CLOUD) | int(ExclusionBit.SHADOW))) == 0
    eligible = bitmask == 0
    clip = np.ones((h, w), dtype=bool)

    win = WindowScienceResult(
        config_version="test",
        sensor="sentinel2" if with_red_edge else "landsat",
        valid_band_mask=np.ones(12 if with_red_edge else 6, dtype=bool),
        indices=SpectralIndices(
            ndvi=ndvi,
            ndre=ndre,
            ndmi=ndmi,
            ci_red_edge=np.full((h, w), np.nan, dtype=np.float32),
            bsi=np.zeros((h, w), dtype=np.float32),
            red_edge_slope=np.full((h, w), np.nan, dtype=np.float32),
        ),
        sam_angle=sam,
        masks=ConfounderMaskResult(
            bitmask=bitmask,
            valid_observation_mask=valid_obs,
            eligible_mask=eligible,
            valid_coverage_pct=round(float(valid_obs.mean() * 100.0), 2),
            eligible_coverage_pct=round(float(eligible.mean() * 100.0), 2),
            reason_counts={"CLOUD_MASKED": 24, "CLOUD_OR_CAST_SHADOW": 16, "BARE_SOIL_OR_FALLOW": 8},
        ),
        severity=SeverityResult(
            score=score,
            category_code=cat,
            category_counts={"healthy": 428, "severe": 100},
            ndvi_deficit=np.zeros((h, w), dtype=np.float32),
            ndre_deficit=np.zeros((h, w), dtype=np.float32),
            ndmi_deficit=np.zeros((h, w), dtype=np.float32),
            sam_norm=np.zeros((h, w), dtype=np.float32),
        ),
        naive_baseline_flagged=np.zeros((h, w), dtype=bool),
    )
    return win, eligible, clip


@pytest.mark.unit
def test_cloud_mask_summary_percentages() -> None:
    win, eligible, clip = _make_fake_window()
    summary = compute_cloud_mask_summary(
        bitmask=win.masks.bitmask,
        valid_observation_mask=win.masks.valid_observation_mask,
        eligible_mask=eligible,
        clip_mask=clip,
        sensor="sentinel2",
    )
    assert summary.total_pixels == 576
    assert summary.cloud_pixels == 24
    assert summary.shadow_pixels == 16
    assert summary.soil_roof_pixels == 8
    assert summary.clear_sky_pct > 90.0
    assert summary.cloud_masked_pct == pytest.approx((24 / 576) * 100.0, abs=0.2)


@pytest.mark.unit
def test_ml_intelligence_deterministic_and_honest() -> None:
    win, eligible, clip = _make_fake_window(with_red_edge=True)
    tr = Affine(20.0, 0.0, 270000.0, 0.0, -20.0, 2340000.0)
    res_a = run_scene_intelligence(
        sensor="sentinel2",
        crs_str="EPSG:32644",
        win_tr=tr,
        win_res=win,
        eligible_mask=eligible,
        clip_mask=clip,
        pixel_area_ha=0.04,
        max_clusters=4,
        seed=42,
    )
    res_b = run_scene_intelligence(
        sensor="sentinel2",
        crs_str="EPSG:32644",
        win_tr=tr,
        win_res=win,
        eligible_mask=eligible,
        clip_mask=clip,
        pixel_area_ha=0.04,
        max_clusters=4,
        seed=42,
    )
    assert res_a["ml_model"].validation_status == "unvalidated_no_ground_truth_labels"  # type: ignore[union-attr]
    assert res_a["ml_model"].has_red_edge is True  # type: ignore[union-attr]
    assert len(res_a["clusters"]) >= 2  # type: ignore[arg-type]
    assert res_a["at_risk_area_ha"] > 0.0  # type: ignore[operator]
    assert res_a["predicted_risk_counts"] == res_b["predicted_risk_counts"]
    assert res_a["clusters"][0].risk_level in {"elevated", "critical"}  # type: ignore[index]


@pytest.mark.unit
def test_ml_intelligence_landsat_without_red_edge() -> None:
    win, eligible, clip = _make_fake_window(with_red_edge=False)
    tr = Affine(30.0, 0.0, 270000.0, 0.0, -30.0, 2340000.0)
    res = run_scene_intelligence(
        sensor="landsat",
        crs_str="EPSG:32644",
        win_tr=tr,
        win_res=win,
        eligible_mask=eligible,
        clip_mask=clip,
        pixel_area_ha=0.09,
        max_clusters=4,
        seed=42,
    )
    ml_meta = res["ml_model"]
    assert ml_meta.has_red_edge is False  # type: ignore[union-attr]
    assert "ndre" not in ml_meta.feature_names  # type: ignore[union-attr]
    assert len(res["clusters"]) >= 2  # type: ignore[arg-type]


@pytest.mark.unit
def test_sentinel2_parallel_fetch_reports_progress(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path)
    provider = Sentinel2Provider(settings, sign_fn=lambda item: item)

    assets = {
        band: SimpleNamespace(
            href=f"https://example.com/{band}.tif",
            media_type="image/tiff",
            extra_fields={},
        )
        for band in SENTINEL2_REQUIRED_BANDS
    }
    fake_item = SimpleNamespace(
        id="S2B_TEST_PARALLEL",
        collection_id="sentinel-2-l2a",
        datetime=datetime(2026, 12, 16, tzinfo=UTC),
        bbox=[78.7, 20.8, 79.1, 21.2],
        geometry={
            "type": "Polygon",
            "coordinates": [[[78.7, 20.8], [79.1, 20.8], [79.1, 21.2], [78.7, 21.2], [78.7, 20.8]]],
        },
        properties={"eo:cloud_cover": 5.0, "proj:epsg": 32644},
        assets=assets,
    )
    provider._fetch_stac_item = lambda _id: fake_item  # type: ignore[method-assign]

    active_threads = 0
    max_concurrent = 0
    lock = threading.Lock()

    def _fake_crop(_href: str, _bbox: tuple[float, float, float, float], dest: Path) -> str:
        nonlocal active_threads, max_concurrent
        with lock:
            active_threads += 1
            max_concurrent = max(max_concurrent, active_threads)
        time.sleep(0.05)
        dest.write_bytes(b"tiff")
        with lock:
            active_threads -= 1
        return "EPSG:32644"

    provider._crop_band_cog = _fake_crop  # type: ignore[method-assign]
    progress_events: list[tuple[int, int, str]] = []

    provider.fetch_aoi(
        "S2B_TEST_PARALLEL",
        AOIInput(bbox=(78.8, 20.9, 79.0, 21.1)),
        tmp_path / "raw",
        bands=["B02", "B03", "B04", "B08", "B11", "SCL"],
        progress_cb=lambda done, total, label: progress_events.append((done, total, label)),
    )

    assert max_concurrent >= 2
    assert len(progress_events) == 6
    assert progress_events[-1][0] == 6
    assert progress_events[-1][1] == 6
