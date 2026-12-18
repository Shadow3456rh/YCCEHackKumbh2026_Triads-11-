"""Deterministic unit tests for temporal ordering, no future leakage, lead time, and severity."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import numpy as np
import pytest

from app.evaluation.protocol import (
    DataLeakageError,
    assert_dev_only_scenes,
    compute_lead_time,
    evaluate_dev_series,
    load_split_manifest,
)
from app.geo.calibration import get_sentinel2_band_centers_nm, get_sentinel2_spectral_bands
from app.providers.base import ProviderError
from app.science.temporal import (
    TemporalObservation,
    analyze_temporal_stack,
    extract_pixel_timeline,
)


def _make_s2_obs(
    scene_id: str,
    acquired_at: datetime,
    *,
    b02: float = 0.04,
    b03: float = 0.07,
    b04: float = 0.04,
    b05: float = 0.11,
    b08: float = 0.42,
    b8a: float = 0.43,
    b11: float = 0.18,
    b12: float = 0.09,
    scl: int = 4,
    width: int = 2,
    height: int = 2,
    crs: str = "EPSG:32644",
) -> TemporalObservation:
    bands = list(get_sentinel2_spectral_bands())
    centers = get_sentinel2_band_centers_nm()
    wl = [centers[b] for b in bands]
    vals = {
        "B01": b02,
        "B02": b02,
        "B03": b03,
        "B04": b04,
        "B05": b05,
        "B06": 0.27,
        "B07": 0.35,
        "B08": b08,
        "B8A": b8a,
        "B09": 0.38,
        "B11": b11,
        "B12": b12,
    }
    vec = np.array([vals[b] for b in bands], dtype=np.float32)
    cube = np.broadcast_to(vec, (height, width, len(bands))).copy()
    q = np.full((height, width), scl, dtype=np.uint8)
    valid = np.full((height, width), scl not in {0, 1}, dtype=bool)
    return TemporalObservation(
        scene_id=scene_id,
        sensor="sentinel2",
        acquired_at=acquired_at,
        cube_bip=cube,
        quality_class=q,
        valid_data_mask=valid,
        crs=crs,
        transform=(20.0, 0.0, 282000.0, 0.0, -20.0, 2335000.0),
        width=width,
        height=height,
        band_names=bands,
        wavelengths_nm=wl,
        good_wavelengths=[True] * len(bands),
    )


@pytest.mark.unit
def test_temporal_ordering_coregistration_and_cross_sensor_guards() -> None:
    t0 = datetime(2026, 1, 1, 5, 30, tzinfo=UTC)
    obs_late = _make_s2_obs("s2_t2", t0 + timedelta(days=10))
    obs_early = _make_s2_obs("s2_t0", t0)
    obs_mid = _make_s2_obs("s2_t1", t0 + timedelta(days=5))

    stack = analyze_temporal_stack([obs_late, obs_early, obs_mid])
    assert [s.scene_id for s in stack.steps] == ["s2_t0", "s2_t1", "s2_t2"]

    # Grid mismatch rejected
    bad_grid = _make_s2_obs("s2_bad_grid", t0 + timedelta(days=15), width=3)
    with pytest.raises(ProviderError) as exc_grid:
        analyze_temporal_stack([obs_early, bad_grid])
    assert exc_grid.value.error_code == "GRID_NOT_COREGISTERED"

    # Cross-sensor stack rejected
    emit_obs = _make_s2_obs("emit_t3", t0 + timedelta(days=15))
    emit_obs.sensor = "emit"
    with pytest.raises(ProviderError) as exc_sensor:
        analyze_temporal_stack([obs_early, emit_obs])
    assert exc_sensor.value.error_code == "CROSS_SENSOR_TEMPORAL_ERROR"


@pytest.mark.unit
def test_strict_no_future_leakage_and_insufficient_history() -> None:
    t0 = datetime(2026, 1, 1, 5, 30, tzinfo=UTC)
    o0 = _make_s2_obs("s0", t0)
    o1 = _make_s2_obs("s1", t0 + timedelta(days=5))
    o2 = _make_s2_obs(
        "s2",
        t0 + timedelta(days=10),
        b04=0.09,
        b05=0.16,
        b08=0.28,
        b8a=0.28,
        b11=0.26,
    )
    o3_mild = _make_s2_obs("s3", t0 + timedelta(days=15))
    o3_extreme = _make_s2_obs(
        "s3",
        t0 + timedelta(days=15),
        b04=0.25,
        b05=0.25,
        b08=0.26,
        b8a=0.26,
        b11=0.35,
    )

    res_a = analyze_temporal_stack([o0, o1, o2, o3_mild])
    res_b = analyze_temporal_stack([o0, o1, o2, o3_extreme])

    # Insufficient history for t=0 and t=1 (< 2 past valid observations)
    assert bool(res_a.steps[0].reference.insufficient_history[0, 0]) is True
    assert bool(res_a.steps[1].reference.insufficient_history[0, 0]) is True
    assert np.isnan(res_a.steps[0].severity_0_100[0, 0])
    assert np.isnan(res_a.steps[1].severity_0_100[0, 0])

    # Step t=2 must be bit-identical regardless of extreme future observation at t=3
    assert bool(res_a.steps[2].reference.insufficient_history[0, 0]) is False
    assert np.isclose(
        res_a.steps[2].severity_0_100[0, 0],
        res_b.steps[2].severity_0_100[0, 0],
        atol=1e-7,
    )
    assert np.isclose(res_a.steps[2].delta_ndvi[0, 0], res_b.steps[2].delta_ndvi[0, 0], atol=1e-7)


@pytest.mark.unit
def test_cloud_gap_persistence_harvest_ambiguity_and_severity_bounds() -> None:
    t0 = datetime(2026, 1, 1, 5, 30, tzinfo=UTC)
    # Two healthy past baselines, cloud gap, two stressed observations, then sudden harvest drop
    obs = [
        _make_s2_obs("d0", t0),
        _make_s2_obs("d1", t0 + timedelta(days=5)),
        _make_s2_obs("d2_cloud", t0 + timedelta(days=10), scl=9),
        _make_s2_obs(
            "d3_stress",
            t0 + timedelta(days=15),
            b04=0.07,
            b05=0.16,
            b08=0.30,
            b8a=0.30,
            b11=0.27,
        ),
        _make_s2_obs(
            "d4_stress",
            t0 + timedelta(days=20),
            b04=0.09,
            b05=0.18,
            b08=0.27,
            b8a=0.27,
            b11=0.28,
        ),
        _make_s2_obs(
            "d5_harvest",
            t0 + timedelta(days=25),
            b04=0.14,
            b05=0.16,
            b08=0.22,
            b8a=0.22,
            b11=0.30,
            scl=5,
        ),
    ]
    stack = analyze_temporal_stack(obs)
    timeline = extract_pixel_timeline(stack, 0, 0)
    assert len(timeline) == 6
    assert timeline[2]["valid_observation"] is False
    assert "CLOUD_MASKED" in timeline[2]["rejection_reasons"]
    assert timeline[2]["severity_0_100"] is None

    # Stressed observations stay strictly inside [0, 100] and trigger alert
    assert 35.0 <= timeline[3]["severity_0_100"] <= 100.0
    assert 35.0 <= timeline[4]["severity_0_100"] <= 100.0
    assert timeline[3]["spectral_alert"] is True
    assert int(stack.steps[4].persistence_count[0, 0]) == 2

    # Sudden large NDVI drop + high BSI flags harvest/phenology ambiguity
    assert timeline[5]["possible_harvest_or_phenology"] is True


@pytest.mark.unit
def test_blind_split_leakage_guard_and_deterministic_dev_eval() -> None:
    manifest = load_split_manifest()
    held_out_id = manifest["splits"]["held_out"]["regions"][0]["scene_ids"][0]
    with pytest.raises(DataLeakageError):
        assert_dev_only_scenes([held_out_id], split_manifest=manifest)

    t0 = datetime(2026, 1, 1, 5, 30, tzinfo=UTC)
    obs = [
        _make_s2_obs("dev_0", t0),
        _make_s2_obs("dev_1", t0 + timedelta(days=5)),
        _make_s2_obs(
            "dev_2",
            t0 + timedelta(days=10),
            b04=0.08,
            b05=0.17,
            b08=0.30,
            b8a=0.30,
            b11=0.26,
        ),
        _make_s2_obs(
            "dev_3",
            t0 + timedelta(days=15),
            b02=0.09,
            b03=0.08,
            b04=0.13,
            b05=0.18,
            b08=0.27,
            b8a=0.27,
            b11=0.27,
        ),
    ]
    eval1 = evaluate_dev_series(obs, split_manifest=manifest, seed=42)
    eval2 = evaluate_dev_series(obs, split_manifest=manifest, seed=42)
    assert eval1 == eval2
    assert eval1["seed"] == 42
    assert eval1["protocol_version"] == "1.0.0-frozen"
    assert len(eval1["absent_ground_truth"]) >= 1


@pytest.mark.unit
def test_lead_time_sign_and_missed_censored_outcomes() -> None:
    dates = [datetime(2026, 1, 1 + i * 5, 5, 30, tzinfo=UTC) for i in range(6)]
    valid = [True] * 6

    # Positive lead: spectral persists at Jan 11, RGB persists at Jan 21 -> +10 days
    pos = compute_lead_time(
        dates=dates,
        spectral_alerts=[False, True, True, True, True, True],
        rgb_alerts=[False, False, False, True, True, True],
        valid_flags=valid,
        persistence=2,
    )
    assert pos.outcome == "matched_lead"
    assert pos.lead_days == 10

    # Negative lead: RGB earlier than spectral -> -5 days
    neg = compute_lead_time(
        dates=dates,
        spectral_alerts=[False, False, True, True, True, True],
        rgb_alerts=[False, True, True, True, True, True],
        valid_flags=valid,
        persistence=2,
    )
    assert neg.outcome == "matched_lead"
    assert neg.lead_days == -5

    # Single-step spike rejected by persistence=2 -> both_missed
    transient = compute_lead_time(
        dates=dates,
        spectral_alerts=[False, True, False, False, False, False],
        rgb_alerts=[False, False, True, False, False, False],
        valid_flags=valid,
        persistence=2,
    )
    assert transient.outcome == "both_missed"
    assert transient.lead_days is None

    # Spectral detects, RGB never triggers -> censored
    censored = compute_lead_time(
        dates=dates,
        spectral_alerts=[False, True, True, False, False, False],
        rgb_alerts=[False] * 6,
        valid_flags=valid,
        persistence=2,
    )
    assert censored.outcome == "spectral_only_rgb_censored"

    # RGB detects, spectral misses -> missed
    missed = compute_lead_time(
        dates=dates,
        spectral_alerts=[False] * 6,
        rgb_alerts=[False, False, True, True, False, False],
        valid_flags=valid,
        persistence=2,
    )
    assert missed.outcome == "rgb_only_spectral_missed"
