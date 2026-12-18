"""Reproducible Phase 09 backend profiler and benchmark harness.

Measures cold and N=100 warm /api/v1/pixel queries on the real Nagpur-Wardha
Sentinel-2 stack plus compute_sam_angle array throughput and peak RSS.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import random
import statistics
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import psutil
import rasterio
from affine import Affine
from fastapi.testclient import TestClient

_REPO_ROOT = Path(__file__).resolve().parents[1]
_API_ROOT = _REPO_ROOT / "services" / "api"
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.config import get_settings  # noqa: E402
from app.geo.grid import rowcol_to_lonlat  # noqa: E402
from app.main import create_app  # noqa: E402
from app.science.engine import SpectralScienceEngine  # noqa: E402
from app.science.masks import compute_valid_wavelength_mask  # noqa: E402
from app.science.sam import build_reference_vector, compute_sam_angle  # noqa: E402

_TARGET_SCENE_ID = "sentinel2:S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642"


def _percentiles(values: list[float]) -> dict[str, float]:
    if not values:
        return {"count": 0, "p50_ms": 0.0, "p95_ms": 0.0, "p99_ms": 0.0, "max_ms": 0.0}
    ordered = sorted(values)

    def pct(p: float) -> float:
        rank = (p / 100.0) * (len(ordered) - 1)
        lo = int(rank)
        hi = min(lo + 1, len(ordered) - 1)
        w = rank - lo
        return ordered[lo] * (1.0 - w) + ordered[hi] * w

    return {
        "count": len(ordered),
        "min_ms": round(ordered[0], 3),
        "p50_ms": round(pct(50.0), 3),
        "p95_ms": round(pct(95.0), 3),
        "p99_ms": round(pct(99.0), 3),
        "max_ms": round(ordered[-1], 3),
        "mean_ms": round(statistics.fmean(ordered), 3),
    }


def _collect_seeded_coords(meta: Any, handle: Any, seed: int, count: int) -> list[tuple[float, float]]:
    """Sample diverse covered coordinates (farm/valid + excluded soil/roof/cloud) cleanly."""
    rng = random.Random(seed)
    tr = Affine(*meta.transform)
    engine = SpectralScienceEngine()
    win_res = engine.analyze_window(handle, 0, 0, meta.height, meta.width)

    excluded_pts = np.argwhere(~win_res.masks.eligible_mask)
    eligible_pts = np.argwhere(win_res.masks.eligible_mask)

    coords: list[tuple[float, float]] = []
    # Mix ~25% excluded points (soil/roof/cloud) and ~75% eligible cropland points
    n_excl = min(len(excluded_pts), max(1, count // 4)) if len(excluded_pts) > 0 else 0
    for idx in rng.sample(range(len(excluded_pts)), n_excl):
        r, c = int(excluded_pts[idx, 0]), int(excluded_pts[idx, 1])
        coords.append(rowcol_to_lonlat(r, c, crs=meta.crs, transform=tr))

    while len(coords) < count:
        if len(eligible_pts) > 0:
            idx = rng.randrange(len(eligible_pts))
            r, c = int(eligible_pts[idx, 0]), int(eligible_pts[idx, 1])
        else:
            r = rng.randrange(meta.height)
            c = rng.randrange(meta.width)
        coords.append(rowcol_to_lonlat(r, c, crs=meta.crs, transform=tr))

    rng.shuffle(coords)
    return coords


def run_benchmark(label: str, n_clicks: int, seed: int) -> dict[str, Any]:
    proc = psutil.Process(os.getpid())
    rss_start_mb = proc.memory_info().rss / (1024 * 1024)

    settings = get_settings()
    app = create_app(settings)
    client = TestClient(app)

    meta = app.state.cube_store.load_metadata(
        "sentinel2",
        _TARGET_SCENE_ID,
        settings.pipeline_version,
    )
    if meta is None:
        raise RuntimeError(
            f"Normalized Sentinel-2 cube not found for {_TARGET_SCENE_ID} "
            f"(pipeline={settings.pipeline_version})."
        )

    handle = app.state.cube_store.open_handle(meta)
    try:
        coords = _collect_seeded_coords(meta, handle, seed=seed, count=n_clicks + 1)
        cold_lon, cold_lat = coords[0]
        warm_coords = coords[1:]

        # 1. Cold first ready-scene pixel query
        t0 = time.perf_counter()
        cold_resp = client.get(
            "/api/v1/pixel",
            params={"scene_id": _TARGET_SCENE_ID, "lon": cold_lon, "lat": cold_lat},
        )
        cold_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        # 2. Warm N diverse seeded clicks with include_history=True
        warm_latencies: list[float] = []
        server_timings: list[float] = []
        status_counts: dict[str, int] = {}
        error_count = 0

        for lon, lat in warm_coords:
            qs = {"scene_id": _TARGET_SCENE_ID, "lon": lon, "lat": lat, "include_history": "true"}
            ts = time.perf_counter()
            resp = client.get("/api/v1/pixel", params=qs)
            dt_ms = (time.perf_counter() - ts) * 1000.0
            if resp.status_code != 200:
                error_count += 1
            else:
                warm_latencies.append(dt_ms)
                body = resp.json()
                server_timings.append(float(body.get("timing_ms", dt_ms)))
                st = str(body.get("analysis_status", "unknown"))
                status_counts[st] = status_counts.get(st, 0) + 1

        # 3. Array SAM microbenchmarks (real Sentinel-2 full cube + EMIT-width 285-band array)
        rfl_s2, _ = handle.read_window(0, 0, meta.height, meta.width)
        valid_band = compute_valid_wavelength_mask(
            meta.wavelengths_nm, meta.good_wavelengths, meta.sensor
        )
        ref_vec, active_ref, min_bands = build_reference_vector(
            sensor=meta.sensor,
            band_names=meta.bands,
            wavelengths_nm=meta.wavelengths_nm,
            valid_band_mask=valid_band,
        )

        # Synthetic EMIT-dimension stress cube (256x256x285 = 18.6M floats) for kernel comparison
        emit_rng = np.random.default_rng(seed)
        emit_cube = emit_rng.uniform(0.02, 0.55, size=(256, 256, 285)).astype(np.float32)
        emit_ref = np.full((285,), 0.25, dtype=np.float32)
        emit_active = np.ones((285,), dtype=bool)
        emit_active[110:125] = False  # water vapor band exclusion simulation

        sam_benchmarks: dict[str, Any] = {}
        try:
            import inspect

            accepts_engine = "engine" in inspect.signature(compute_sam_angle).parameters
        except Exception:
            accepts_engine = False

        def time_sam(cube: np.ndarray, r_vec: np.ndarray, act: np.ndarray, m_b: int, **kw: Any) -> float:
            t_s = time.perf_counter()
            for _ in range(3):
                compute_sam_angle(cube, r_vec, act, min_valid_bands=m_b, **kw)
            return round(((time.perf_counter() - t_s) / 3.0) * 1000.0, 3)

        if accepts_engine:
            sam_benchmarks["s2_cube_python_ms"] = time_sam(
                rfl_s2, ref_vec, active_ref, min_bands, engine="python"
            )
            sam_benchmarks["emit_285band_python_ms"] = time_sam(
                emit_cube, emit_ref, emit_active, 20, engine="python"
            )
            try:
                import spectraearth_rs  # noqa: F401

                sam_benchmarks["rust_extension_loaded"] = True
                sam_benchmarks["s2_cube_rust_ms"] = time_sam(
                    rfl_s2, ref_vec, active_ref, min_bands, engine="rust"
                )
                sam_benchmarks["emit_285band_rust_ms"] = time_sam(
                    emit_cube, emit_ref, emit_active, 20, engine="rust"
                )
            except ImportError:
                sam_benchmarks["rust_extension_loaded"] = False
        else:
            sam_benchmarks["s2_cube_python_ms"] = time_sam(rfl_s2, ref_vec, active_ref, min_bands)
            sam_benchmarks["emit_285band_python_ms"] = time_sam(
                emit_cube, emit_ref, emit_active, 20
            )
            sam_benchmarks["rust_extension_loaded"] = False

        rss_end_mb = proc.memory_info().rss / (1024 * 1024)
        peak_wset_mb = getattr(proc.memory_info(), "peak_wset", proc.memory_info().rss) / (
            1024 * 1024
        )

        return {
            "label": label,
            "timestamp_utc": datetime.now(UTC).isoformat(),
            "seed": seed,
            "n_warm_clicks": n_clicks,
            "scene_id": _TARGET_SCENE_ID,
            "scene_shape": [meta.height, meta.width, meta.band_count],
            "environment": {
                "os": platform.platform(),
                "python": platform.python_version(),
                "numpy": np.__version__,
                "rasterio": rasterio.__version__,
                "cpu_count": os.cpu_count(),
            },
            "cold_first_pixel": {
                "status_code": cold_resp.status_code,
                "elapsed_ms": cold_ms,
            },
            "warm_pixel_http": _percentiles(warm_latencies),
            "warm_pixel_server_timing": _percentiles(server_timings),
            "error_count": error_count,
            "analysis_status_counts": status_counts,
            "sam_benchmarks": sam_benchmarks,
            "memory": {
                "rss_start_mb": round(rss_start_mb, 2),
                "rss_end_mb": round(rss_end_mb, 2),
                "peak_working_set_mb": round(peak_wset_mb, 2),
            },
        }
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="SpectraEarth Phase 09 backend benchmark.")
    parser.add_argument("--label", default="baseline")
    parser.add_argument("--clicks", type=int, default=100)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    result = run_benchmark(label=args.label, n_clicks=args.clicks, seed=args.seed)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
