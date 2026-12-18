"""Real-scene integration tests for /pixel, /tiles, /analysis/summary, and API latency."""

from __future__ import annotations

import io
import random

import morecantile
import numpy as np
import pytest
from affine import Affine
from fastapi.testclient import TestClient
from PIL import Image

from app.config import get_settings
from app.geo.grid import rowcol_to_lonlat
from app.main import create_app
from app.science.engine import SpectralScienceEngine

_TARGET_SCENE_ID = "sentinel2:S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642"


@pytest.mark.integration
def test_real_scene_pixel_tile_summary_and_api_latency() -> None:
    settings = get_settings()
    app = create_app(settings)
    meta = app.state.cube_store.load_metadata(
        "sentinel2",
        _TARGET_SCENE_ID,
        settings.pipeline_version,
    )
    if meta is None:
        app.state.cube_store.close_all()
        app.state.registry.close()
        pytest.skip("Real normalized Nagpur-Wardha Sentinel-2 cube not present.")

    client = TestClient(app)
    try:
        handle = app.state.cube_store.open_handle(meta)
        tr = Affine(*meta.transform)
        rfl_win, q_win = handle.read_window(0, 0, meta.height, meta.width)
        win_res = SpectralScienceEngine().analyze_window(handle, 0, 0, meta.height, meta.width)

        # Find at least one excluded pixel (bare soil / bright roof)
        excluded_pts = np.argwhere(win_res.masks.bitmask > 0)
        assert len(excluded_pts) >= 1
        # Find a persistent confounder pixel (excluded even with multi-date history)
        er, ec = int(excluded_pts[0, 0]), int(excluded_pts[0, 1])
        persistent_coord: tuple[int, int] | None = None
        for pt in excluded_pts[:50]:
            pr, pc = int(pt[0]), int(pt[1])
            plon, plat = rowcol_to_lonlat(pr, pc, crs=meta.crs, transform=tr)
            probe = client.get(
                "/api/v1/pixel",
                params={"scene_id": _TARGET_SCENE_ID, "lon": plon, "lat": plat},
            ).json()
            if probe["analysis_status"] == "excluded":
                persistent_coord = (pr, pc)
                break
        if persistent_coord is not None:
            er, ec = persistent_coord

        test_coords = [
            (er, ec, persistent_coord is not None),
            (10, 10, False),
            (meta.height // 2, meta.width // 2, False),
            (meta.height // 3, meta.width // 3, False),
            (meta.height - 10, meta.width - 10, False),
        ]

        b_idx = {b: i for i, b in enumerate(meta.bands)}
        for r, c, expect_excluded in test_coords:
            lon, lat = rowcol_to_lonlat(r, c, crs=meta.crs, transform=tr)
            resp = client.get(
                "/api/v1/pixel",
                params={"scene_id": _TARGET_SCENE_ID, "lon": lon, "lat": lat},
            )
            assert resp.status_code == 200
            data = resp.json()
            assert data["covered"] is True
            assert data["row"] == r and data["col"] == c
            assert data["quality_class"] == int(q_win[0, r, c])
            assert len(data["samples"]) == 12
            assert data["samples"][b_idx["B08"]]["reflectance"] == pytest.approx(
                float(rfl_win[r, c, b_idx["B08"]]),
                abs=1e-5,
            )
            assert len(data["temporal_observations"]) >= 1
            if expect_excluded:
                assert data["analysis_status"] == "excluded"
                assert data["severity"]["score"] is None
                assert len(data["rejection_reasons"]) >= 1

        # Tiles metadata + 4 real layers at zoom 13
        meta_resp = client.get(f"/api/v1/tiles/{_TARGET_SCENE_ID}/metadata")
        assert meta_resp.status_code == 200
        lon_mid, lat_mid = rowcol_to_lonlat(
            meta.height // 2,
            meta.width // 2,
            crs=meta.crs,
            transform=tr,
        )
        tile = morecantile.tms.get("WebMercatorQuad").tile(lon_mid, lat_mid, 13)
        for layer in ("rgb", "stress", "quality", "ndvi"):
            t_resp = client.get(
                f"/api/v1/tiles/{_TARGET_SCENE_ID}/{layer}/{tile.z}/{tile.x}/{tile.y}.png"
            )
            assert t_resp.status_code == 200
            arr = np.asarray(Image.open(io.BytesIO(t_resp.content)))
            assert arr.shape == (256, 256, 4)
            assert arr[:, :, 3].max() > 0

        # Summary check
        sum_resp = client.post("/api/v1/analysis/summary", json={"scene_id": _TARGET_SCENE_ID})
        assert sum_resp.status_code == 200
        sum_data = sum_resp.json()
        assert sum_data["total_pixels"] == meta.height * meta.width
        assert sum_data["analyzed_area_ha"] > 0.0

        # Record server-side cold + 50 seeded random warm /pixel latencies (API-only)
        rng = random.Random(42)
        cold_r, cold_c = rng.randrange(meta.height), rng.randrange(meta.width)
        cold_lon, cold_lat = rowcol_to_lonlat(cold_r, cold_c, crs=meta.crs, transform=tr)
        cold_resp = client.get(
            "/api/v1/pixel",
            params={"scene_id": _TARGET_SCENE_ID, "lon": cold_lon, "lat": cold_lat},
        )
        cold_ms = cold_resp.json()["timing_ms"]
        payload_bytes = len(cold_resp.content)

        warm_ms: list[float] = []
        for _ in range(50):
            rr = rng.randrange(meta.height)
            cc = rng.randrange(meta.width)
            rlon, rlat = rowcol_to_lonlat(rr, cc, crs=meta.crs, transform=tr)
            w_resp = client.get(
                "/api/v1/pixel",
                params={"scene_id": _TARGET_SCENE_ID, "lon": rlon, "lat": rlat},
            )
            assert w_resp.status_code == 200
            warm_ms.append(float(w_resp.json()["timing_ms"]))

        p50 = float(np.percentile(warm_ms, 50))
        p95 = float(np.percentile(warm_ms, 95))
        p99 = float(np.percentile(warm_ms, 99))
        w_max = float(np.max(warm_ms))
        print(
            f"\n[API-only /pixel latency] scene={_TARGET_SCENE_ID}, "
            f"cold_ms={cold_ms:.2f}, warm_n=50 p50={p50:.2f}ms p95={p95:.2f}ms "
            f"p99={p99:.2f}ms max={w_max:.2f}ms payload_bytes={payload_bytes}"
        )
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()
