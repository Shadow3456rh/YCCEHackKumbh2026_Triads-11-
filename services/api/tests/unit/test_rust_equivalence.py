"""Unit tests for Phase 09 Rust PyO3 equivalence, engine fallback, and observability metrics."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.science.sam import compute_sam_angle, get_active_science_engine, is_rust_available


@pytest.mark.unit
def test_sam_rust_and_python_numerical_equivalence() -> None:
    rng = np.random.default_rng(42)

    # 1. Sentinel-2 12-band cube with valid vegetation, zeros, and NaN gaps
    s2_cube = rng.uniform(0.02, 0.55, size=(16, 16, 12)).astype(np.float32)
    s2_cube[0, 0, :] = 0.0  # zero norm -> NaN
    s2_cube[0, 1, :10] = np.nan  # insufficient overlap -> NaN
    s2_ref = rng.uniform(0.03, 0.45, size=(12,)).astype(np.float32)
    s2_active = np.array([True] * 11 + [False], dtype=bool)

    py_s2 = compute_sam_angle(s2_cube, s2_ref, s2_active, min_valid_bands=4, engine="python")
    assert np.isnan(py_s2[0, 0])
    assert np.isnan(py_s2[0, 1])

    if not is_rust_available():
        assert get_active_science_engine("auto") == "python"
        pytest.skip("Compiled spectraearth_rs extension not present; Python fallback verified.")

    assert get_active_science_engine("auto") == "rust"
    assert get_active_science_engine("python") == "python"

    rs_s2 = compute_sam_angle(s2_cube, s2_ref, s2_active, min_valid_bands=4, engine="rust")
    assert np.array_equal(np.isnan(py_s2), np.isnan(rs_s2))
    np.testing.assert_allclose(py_s2, rs_s2, rtol=1e-5, atol=1e-5, equal_nan=True)

    # 2. Hyperspectral EMIT 285-band non-trivial workload exercising bounded Rayon pool
    emit_cube = rng.uniform(0.01, 0.6, size=(64, 64, 285)).astype(np.float32)
    emit_cube[10, 10, 50:120] = np.nan
    emit_cube[20, 20, :] = 0.0
    emit_ref = rng.uniform(0.05, 0.5, size=(285,)).astype(np.float32)
    emit_active = np.ones((285,), dtype=bool)
    emit_active[110:128] = False

    py_emit = compute_sam_angle(
        emit_cube, emit_ref, emit_active, min_valid_bands=20, engine="python"
    )
    rs_emit = compute_sam_angle(
        emit_cube,
        emit_ref,
        emit_active,
        min_valid_bands=20,
        engine="rust",
        max_threads=4,
    )
    assert np.array_equal(np.isnan(py_emit), np.isnan(rs_emit))
    np.testing.assert_allclose(py_emit, rs_emit, rtol=1e-5, atol=1e-5, equal_nan=True)


@pytest.mark.unit
def test_observability_metrics_endpoint_is_secret_safe(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        data_dir=tmp_path,
        earthdata_token="secret-should-never-appear",
        science_engine="auto",
    )
    app = create_app(settings)
    client = TestClient(app)

    # Exercise tracker directly and verify endpoint output
    app.state.metrics.record_pixel_query(
        elapsed_ms=4.2,
        server_timing_ms=4.0,
        analysis_status="ok",
    )
    resp = client.get("/api/v1/observability/metrics")
    assert resp.status_code == 200
    assert "secret-should-never-appear" not in resp.text

    payload = resp.json()
    assert payload["configured_science_engine"] == "auto"
    assert payload["active_science_engine"] in {"rust", "python"}
    assert payload["pixel_queries_total"] >= 1
    assert payload["pixel_latency_ms"]["p50"] >= 4.0
    assert payload["process_memory_mb"]["rss_mb"] > 0.0
