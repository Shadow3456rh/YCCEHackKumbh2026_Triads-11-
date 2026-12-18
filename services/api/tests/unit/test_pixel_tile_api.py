"""Deterministic API unit tests for /pixel, /tiles, /analysis/summary, and concurrency."""

from __future__ import annotations

import io
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import morecantile
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from rasterio.transform import from_origin

from app.config import Settings
from app.geo.calibration import get_sentinel2_band_centers_nm, get_sentinel2_spectral_bands
from app.geo.grid import rowcol_to_lonlat
from app.main import create_app
from app.schemas.cubes import NormalizedCubeMetadata
from app.schemas.scenes import AssetReference, SceneRecord


def _setup_prepared_scene(tmp_path: Path) -> tuple[TestClient, NormalizedCubeMetadata, object]:
    settings = Settings(_env_file=None, data_dir=tmp_path)
    app = create_app(settings)
    bands = list(get_sentinel2_spectral_bands())
    centers = get_sentinel2_band_centers_nm()
    wl = [centers[b] for b in bands]
    idx = {b: i for i, b in enumerate(bands)}

    # 4x4 grid at 20m in EPSG:32644: (0,0) healthy crop; (0,1) cloud (SCL=9)
    cube_bip = np.full((4, 4, len(bands)), 0.12, dtype=np.float32)
    cube_bip[:, :, idx["B02"]] = 0.04
    cube_bip[:, :, idx["B03"]] = 0.07
    cube_bip[:, :, idx["B04"]] = 0.04
    cube_bip[:, :, idx["B05"]] = 0.11
    cube_bip[:, :, idx["B08"]] = 0.42
    cube_bip[:, :, idx["B8A"]] = 0.43
    cube_bip[:, :, idx["B11"]] = 0.18
    cube_bip[0, 1, :] = 0.48  # Cloud pixel raw reflectance

    q_class = np.full((4, 4), 4, dtype=np.uint8)
    q_class[0, 1] = 9  # Cloud High Probability
    valid_mask = np.ones((4, 4), dtype=np.uint8)

    tr = from_origin(282000.0, 2335000.0, 20.0, 20.0)
    scene_id = "sentinel2:S2_API_TEST_01"
    rec = SceneRecord(
        scene_id=scene_id,
        sensor="sentinel2",
        product="S2MSI2A",
        version="05.11",
        source_item_id="S2_API_TEST_01",
        collection_id="sentinel-2-l2a",
        acquisition_mode="local",
        acquired_at=datetime(2026, 1, 15, 5, 20, 49, tzinfo=UTC),
        ingested_at=datetime.now(UTC),
        footprint_geojson={
            "type": "Polygon",
            "coordinates": [
                [
                    [78.90, 21.10],
                    [78.91, 21.10],
                    [78.91, 21.11],
                    [78.90, 21.11],
                    [78.90, 21.10],
                ]
            ],
        },
        bbox=(78.90, 21.10, 78.91, 21.11),
        crs="EPSG:32644",
        bands=bands,
        assets=[
            AssetReference(
                band_id="B04",
                asset_key="B04",
                href_sanitized="local://B04.tif",
                present=True,
            )
        ],
        local_artifact_ids=["local/S2_API_TEST_01/B04.tif"],
        status="fetched_raw",
        pipeline_version=settings.pipeline_version,
    )
    app.state.registry.upsert_scene(rec)

    meta = NormalizedCubeMetadata(
        scene_id=scene_id,
        sensor="sentinel2",
        product="S2MSI2A",
        version="05.11",
        acquired_at=rec.acquired_at,
        normalized_at=datetime.now(UTC),
        pipeline_version=settings.pipeline_version,
        crs="EPSG:32644",
        transform=(tr.a, tr.b, tr.c, tr.d, tr.e, tr.f),
        width=4,
        height=4,
        band_count=len(bands),
        analysis_resolution_m=20.0,
        native_resolutions_m={b: 20.0 for b in bands},
        bands=bands,
        wavelengths_nm=wl,
        good_wavelengths=[True] * len(bands),
        bbox_wgs84=(78.9001, 21.1029, 78.9009, 21.1037),
        quality_layer="SCL",
        reflectance_mmap_path="",
        quality_tif_path="",
        cube_meta_path="",
        reflectance_sha256="",
        quality_sha256="",
    )
    saved_meta = app.state.cube_store.write_cube(
        metadata=meta,
        reflectance_bip=cube_bip,
        quality_class=q_class,
        valid_mask=valid_mask,
    )
    return TestClient(app), saved_meta, app


@pytest.mark.unit
def test_pixel_endpoint_valid_rejected_outside_and_error_states(tmp_path: Path) -> None:
    client, meta, app = _setup_prepared_scene(tmp_path)
    try:
        # OpenAPI route check
        openapi = client.get("/openapi.json").json()
        for expected_path in (
            "/api/v1/pixel",
            "/api/v1/tiles/{scene_id}/metadata",
            "/api/v1/tiles/{scene_id}/{layer}/{z}/{x}/{y}.png",
            "/api/v1/analysis/summary",
        ):
            assert expected_path in openapi["paths"]

        tr = from_origin(282000.0, 2335000.0, 20.0, 20.0)
        lon_ok, lat_ok = rowcol_to_lonlat(0, 0, crs=meta.crs, transform=tr)
        resp_ok = client.get(
            "/api/v1/pixel",
            params={"scene_id": meta.scene_id, "lon": lon_ok, "lat": lat_ok},
        )
        assert resp_ok.status_code == 200
        # Ensure strict JSON without NaN/Infinity
        parsed = json.loads(resp_ok.text)
        assert parsed["covered"] is True
        assert parsed["analysis_status"] == "ok"
        assert parsed["indices"]["ndvi"] == pytest.approx((0.42 - 0.04) / (0.42 + 0.04), abs=1e-4)
        assert parsed["severity"]["category"] == "healthy"
        assert len(parsed["samples"]) == 12

        # Cloud pixel retains raw spectrum (0.48) and explicit exclusion reason
        lon_cld, lat_cld = rowcol_to_lonlat(0, 1, crs=meta.crs, transform=tr)
        resp_cld = client.get(
            "/api/v1/pixel",
            params={"scene_id": meta.scene_id, "lon": lon_cld, "lat": lat_cld},
        )
        assert resp_cld.status_code == 200
        cld_data = resp_cld.json()
        assert cld_data["analysis_status"] == "excluded"
        assert "CLOUD_MASKED" in cld_data["rejection_reasons"]
        assert cld_data["severity"]["score"] is None
        assert cld_data["severity"]["category"] == "unknown"
        assert cld_data["samples"][0]["reflectance"] == pytest.approx(0.48, abs=1e-4)

        # Outside scene extent
        resp_oob = client.get(
            "/api/v1/pixel",
            params={"scene_id": meta.scene_id, "lon": 10.0, "lat": 10.0},
        )
        assert resp_oob.status_code == 200
        assert resp_oob.json()["covered"] is False
        assert resp_oob.json()["analysis_status"] == "outside_coverage"

        # Invalid coordinates -> 422
        assert client.get(
            "/api/v1/pixel",
            params={"scene_id": meta.scene_id, "lon": 999.0, "lat": 20.0},
        ).status_code == 422
        # Unknown scene -> 404
        assert client.get(
            "/api/v1/pixel",
            params={"scene_id": "sentinel2:UNKNOWN", "lon": 78.9, "lat": 21.1},
        ).status_code == 404

        # Unprepared scene -> 409
        unprep = SceneRecord(
            scene_id="sentinel2:UNPREP",
            sensor="sentinel2",
            product="S2MSI2A",
            version="05.11",
            source_item_id="UNPREP",
            collection_id="sentinel-2-l2a",
            acquired_at=meta.acquired_at,
            ingested_at=meta.normalized_at,
            footprint_geojson={
                "type": "Polygon",
                "coordinates": [
                    [[78.0, 20.0], [78.1, 20.0], [78.1, 20.1], [78.0, 20.1], [78.0, 20.0]]
                ],
            },
            bbox=(78.0, 20.0, 78.1, 20.1),
            pipeline_version=meta.pipeline_version,
        )
        app.state.registry.upsert_scene(unprep)
        assert client.get(
            "/api/v1/pixel",
            params={"scene_id": "sentinel2:UNPREP", "lon": 78.05, "lat": 20.05},
        ).status_code == 409

        # Missing normalized artifact -> 503
        app.state.cube_store.close_all()
        Path(meta.reflectance_mmap_path).unlink()
        assert client.get(
            "/api/v1/pixel",
            params={"scene_id": meta.scene_id, "lon": lon_ok, "lat": lat_ok},
        ).status_code == 503
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()


@pytest.mark.unit
def test_tiles_summary_and_concurrent_pixel_queries(tmp_path: Path) -> None:
    client, meta, app = _setup_prepared_scene(tmp_path)
    try:
        meta_resp = client.get(f"/api/v1/tiles/{meta.scene_id}/metadata")
        assert meta_resp.status_code == 200
        assert [layer["layer"] for layer in meta_resp.json()["layers"]] == [
            "rgb",
            "stress",
            "quality",
            "ndvi",
        ]

        # Invalid layer -> 422
        assert client.get(
            f"/api/v1/tiles/{meta.scene_id}/badlayer/13/5000/3000.png"
        ).status_code == 422

        # Outside tile returns 256x256 transparent PNG
        oob_tile = client.get(f"/api/v1/tiles/{meta.scene_id}/stress/13/0/0.png")
        assert oob_tile.status_code == 200
        assert oob_tile.headers["content-type"] == "image/png"
        img_oob = Image.open(io.BytesIO(oob_tile.content))
        assert img_oob.size == (256, 256)
        assert np.asarray(img_oob)[:, :, 3].max() == 0

        # Tile intersecting scene has opaque pixels
        tr = from_origin(282000.0, 2335000.0, 20.0, 20.0)
        lon_c, lat_c = rowcol_to_lonlat(1, 1, crs=meta.crs, transform=tr)
        t = morecantile.tms.get("WebMercatorQuad").tile(lon_c, lat_c, 15)
        for layer in ("rgb", "stress", "quality", "ndvi"):
            t_resp = client.get(f"/api/v1/tiles/{meta.scene_id}/{layer}/{t.z}/{t.x}/{t.y}.png")
            assert t_resp.status_code == 200
            arr = np.asarray(Image.open(io.BytesIO(t_resp.content)))
            assert arr.shape == (256, 256, 4)
            assert arr[:, :, 3].max() > 0

        # Summary endpoint
        sum_resp = client.post("/api/v1/analysis/summary", json={"scene_id": meta.scene_id})
        assert sum_resp.status_code == 200
        s_data = sum_resp.json()
        assert s_data["total_pixels"] == 16
        assert s_data["eligible_pixels"] == 15
        assert s_data["excluded_pixels"] == 1

        # Concurrent pixel requests
        def _query(_i: int) -> int:
            r = client.get(
                "/api/v1/pixel",
                params={"scene_id": meta.scene_id, "lon": lon_c, "lat": lat_c},
            )
            return r.status_code

        with ThreadPoolExecutor(max_workers=8) as pool:
            codes = list(pool.map(_query, range(32)))
        assert all(c == 200 for c in codes)
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()
