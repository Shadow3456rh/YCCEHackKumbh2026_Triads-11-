"""Unit tests for Phase 08 district/AOI report aggregation and PDF/CSV/JSON exports."""

from __future__ import annotations

import csv
import io
import json
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pyproj
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader
from rasterio.transform import from_origin
from shapely.geometry import box, mapping
from shapely.ops import transform as shapely_transform

from app.config import Settings
from app.geo.calibration import get_sentinel2_band_centers_nm, get_sentinel2_spectral_bands
from app.main import create_app
from app.schemas.cubes import NormalizedCubeMetadata
from app.schemas.scenes import AssetReference, SceneRecord


def _register_and_save_cube(
    *,
    app,
    settings: Settings,
    tmp_path: Path,
    scene_id: str,
    acquired_at: datetime,
    stressed: bool,
) -> tuple[tuple[float, float, float, float], object]:
    bands = list(get_sentinel2_spectral_bands())
    centers = get_sentinel2_band_centers_nm()
    wl = [centers[b] for b in bands]
    idx = {b: i for i, b in enumerate(bands)}

    # 8x8 at 20 m -> 64 pixels * 0.04 ha = 2.56 ha total
    cube_bip = np.full((8, 8, len(bands)), 0.12, dtype=np.float32)
    cube_bip[:, :, idx["B02"]] = 0.04
    cube_bip[:, :, idx["B03"]] = 0.07
    cube_bip[:, :, idx["B04"]] = 0.045
    cube_bip[:, :, idx["B05"]] = 0.11
    cube_bip[:, :, idx["B08"]] = 0.44
    cube_bip[:, :, idx["B8A"]] = 0.45
    cube_bip[:, :, idx["B11"]] = 0.17

    if stressed:
        # 2x2 contiguous stressed agricultural patch (4 px = 0.16 ha) at rows [1:3], cols [1:3]
        cube_bip[1:3, 1:3, idx["B04"]] = 0.12
        cube_bip[1:3, 1:3, idx["B05"]] = 0.16
        cube_bip[1:3, 1:3, idx["B08"]] = 0.24
        cube_bip[1:3, 1:3, idx["B8A"]] = 0.25
        cube_bip[1:3, 1:3, idx["B11"]] = 0.27

    q_class = np.full((8, 8), 4, dtype=np.uint8)
    q_class[6, 6] = 9  # Cloud high probability (excluded)
    q_class[6, 7] = 9  # Cloud high probability (excluded)
    valid_mask = np.ones((8, 8), dtype=np.uint8)

    tr = from_origin(282000.0, 2335000.0, 20.0, 20.0)
    to_wgs = pyproj.Transformer.from_crs("EPSG:32644", "EPSG:4326", always_xy=True)
    x0, y1 = tr * (0, 8)
    x1, y0 = tr * (8, 0)
    proj_box = box(x0, y1, x1, y0)
    wgs_geom = shapely_transform(to_wgs.transform, proj_box)
    bbox_wgs = tuple(float(v) for v in wgs_geom.bounds)

    rec = SceneRecord(
        scene_id=scene_id,
        sensor="sentinel2",
        product="S2MSI2A",
        version="05.11",
        source_item_id=scene_id.split(":", 1)[1],
        collection_id="sentinel-2-l2a",
        acquisition_mode="local",
        acquired_at=acquired_at,
        ingested_at=datetime.now(UTC),
        footprint_geojson=mapping(wgs_geom),
        bbox=bbox_wgs,  # type: ignore[arg-type]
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
        local_artifact_ids=[f"local/{scene_id}/B04.tif"],
        status="fetched_raw",
        pipeline_version=settings.pipeline_version,
    )
    app.state.registry.upsert_scene(rec)

    meta = NormalizedCubeMetadata(
        scene_id=scene_id,
        sensor="sentinel2",
        product="S2MSI2A",
        version="05.11",
        acquired_at=acquired_at,
        normalized_at=datetime.now(UTC),
        pipeline_version=settings.pipeline_version,
        crs="EPSG:32644",
        transform=(tr.a, tr.b, tr.c, tr.d, tr.e, tr.f),
        width=8,
        height=8,
        band_count=len(bands),
        analysis_resolution_m=20.0,
        native_resolutions_m={b: 10.0 for b in bands},
        bands=bands,
        wavelengths_nm=wl,
        good_wavelengths=[True] * len(bands),
        bbox_wgs84=bbox_wgs,  # type: ignore[arg-type]
        quality_layer="SCL",
        reflectance_mmap_path=str(tmp_path / "placeholder.dat"),
        quality_tif_path=str(tmp_path / "placeholder.tif"),
        cube_meta_path=str(tmp_path / "placeholder.json"),
        reflectance_sha256="0" * 64,
        quality_sha256="0" * 64,
    )
    app.state.cube_store.write_cube(
        metadata=meta,
        reflectance_bip=cube_bip,
        quality_class=q_class,
        valid_mask=valid_mask,
    )
    return bbox_wgs, tr  # type: ignore[return-value]


@pytest.mark.unit
def test_report_area_reconciliation_clipping_and_no_double_counting(tmp_path: Path) -> None:
    settings = Settings(_env_file=None, data_dir=tmp_path)
    app = create_app(settings)
    bbox_wgs, tr = _register_and_save_cube(
        app=app,
        settings=settings,
        tmp_path=tmp_path,
        scene_id="sentinel2:S2_REP_BASELINE",
        acquired_at=datetime(2026, 1, 10, 5, 20, 49, tzinfo=UTC),
        stressed=False,
    )
    _register_and_save_cube(
        app=app,
        settings=settings,
        tmp_path=tmp_path,
        scene_id="sentinel2:S2_REP_TARGET",
        acquired_at=datetime(2026, 1, 15, 5, 20, 49, tzinfo=UTC),
        stressed=True,
    )

    client = TestClient(app)
    try:
        # 1. Full scene report checks area, temporal delta, priority zones, & district guard
        resp = client.post(
            "/api/v1/reports/generate",
            json={
                "scene_id": "sentinel2:S2_REP_TARGET",
                "scope_type": "farm_polygon",
                "scope_name": "Plot_Block_Alpha",
                "top_k_zones": 3,
            },
        )
        assert resp.status_code == 200
        rep = resp.json()
        ab = rep["area_breakdown"]
        assert ab["total_clipped_pixels"] == 64
        assert ab["excluded_pixels"] == 2  # 2 cloud pixels
        assert ab["eligible_pixels"] == 62
        assert ab["reconciliation_ok"] is True
        assert ab["observed_area_ha"] == pytest.approx(2.56, abs=0.01)
        assert ab["analyzed_agricultural_area_ha"] == pytest.approx(2.48, abs=0.01)
        assert ab["excluded_or_unknown_area_ha"] == pytest.approx(0.08, abs=0.01)
        stress_sum = (
            ab["mild_stress_area_ha"]
            + ab["moderate_stress_area_ha"]
            + ab["severe_stress_area_ha"]
        )
        assert stress_sum == pytest.approx(ab["total_potential_stress_area_ha"], abs=0.01)
        assert ab["total_potential_stress_area_ha"] >= 0.16

        # Dynamically derived priority cluster covers the 4 stressed pixels (0.16 ha)
        assert len(rep["priority_zones"]) >= 1
        top_zone = rep["priority_zones"][0]
        assert top_zone["pixel_count"] == 4
        assert top_zone["area_ha"] == pytest.approx(0.16, abs=0.01)
        assert bbox_wgs[0] <= top_zone["centroid_lon"] <= bbox_wgs[2]
        assert bbox_wgs[1] <= top_zone["centroid_lat"] <= bbox_wgs[3]

        # Same-sensor temporal delta automatically links 2026-01-10 -> 2026-01-15
        assert rep["temporal_delta"] is not None
        assert rep["temporal_delta"]["baseline_scene_id"] == "sentinel2:S2_REP_BASELINE"
        assert rep["temporal_delta"]["days_between"] == 5
        assert rep["temporal_delta"]["common_eligible_pixels"] == 62
        assert rep["temporal_delta"]["mean_delta_ndvi"] < 0.0

        # 2. Adjacent west and east polygons must partition pixels cleanly without double counting
        to_wgs = pyproj.Transformer.from_crs("EPSG:32644", "EPSG:4326", always_xy=True)
        wx0, wy1 = tr * (0, 8)
        wx_mid, wy0 = tr * (4, 0)
        ex1, _ = tr * (8, 0)
        west_wgs = mapping(shapely_transform(to_wgs.transform, box(wx0, wy1, wx_mid, wy0)))
        east_wgs = mapping(shapely_transform(to_wgs.transform, box(wx_mid, wy1, ex1, wy0)))

        r_west = client.post(
            "/api/v1/reports/generate",
            json={
                "scene_id": "sentinel2:S2_REP_TARGET",
                "aoi": {"geometry": west_wgs},
                "scope_name": "West",
            },
        ).json()
        r_east = client.post(
            "/api/v1/reports/generate",
            json={
                "scene_id": "sentinel2:S2_REP_TARGET",
                "aoi": {"geometry": east_wgs},
                "scope_name": "East",
            },
        ).json()
        assert (
            r_west["area_breakdown"]["total_clipped_pixels"]
            + r_east["area_breakdown"]["total_clipped_pixels"]
            == 64
        )

        # 3. Partial overlap beyond scene east boundary reports unobserved_outside_scene_area_ha > 0
        partial_wgs = mapping(
            shapely_transform(to_wgs.transform, box(wx_mid, wy1, ex1 + 160.0, wy0))
        )
        r_partial = client.post(
            "/api/v1/reports/generate",
            json={
                "scene_id": "sentinel2:S2_REP_TARGET",
                "aoi": {"geometry": partial_wgs},
                "scope_name": "Partial",
            },
        )
        assert r_partial.status_code == 200
        rp = r_partial.json()
        assert rp["partial_scene_overlap"] is True
        assert rp["area_breakdown"]["unobserved_outside_scene_area_ha"] > 1.0

        # 4. Empty/disjoint region -> 422 NO_PIXEL_OVERLAP
        r_empty = client.post(
            "/api/v1/reports/generate",
            json={"scene_id": "sentinel2:S2_REP_TARGET", "aoi": {"bbox": [74.0, 14.0, 74.1, 14.1]}},
        )
        assert r_empty.status_code == 422
        assert r_empty.json()["detail"]["error_code"] == "NO_PIXEL_OVERLAP"

        # 5. verified_district without explicit boundary_source -> 422
        r_bad_dist = client.post(
            "/api/v1/reports/generate",
            json={
                "scene_id": "sentinel2:S2_REP_TARGET",
                "scope_type": "verified_district",
                "scope_name": "InventedDistrict",
            },
        )
        assert r_bad_dist.status_code == 422
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()


@pytest.mark.unit
def test_report_exports_pdf_csv_json_contain_exact_values_and_caveats(tmp_path: Path) -> None:
    settings = Settings(_env_file=None, data_dir=tmp_path)
    app = create_app(settings)
    _register_and_save_cube(
        app=app,
        settings=settings,
        tmp_path=tmp_path,
        scene_id="sentinel2:S2_EXP_01",
        acquired_at=datetime(2026, 1, 15, 5, 20, 49, tzinfo=UTC),
        stressed=True,
    )

    client = TestClient(app)
    try:
        req_payload = {
            "scene_id": "sentinel2:S2_EXP_01",
            "scope_type": "verified_district",
            "scope_name": "Wardha_Test_Block",
            "boundary_source": "unit_test_reference_boundary_v1",
        }

        pdf_resp = client.post("/api/v1/reports/export?format=pdf", json=req_payload)
        assert pdf_resp.status_code == 200
        assert pdf_resp.headers["content-type"].startswith("application/pdf")
        assert pdf_resp.content.startswith(b"%PDF")

        reader = PdfReader(io.BytesIO(pdf_resp.content))
        pdf_text = "\n".join(page.extract_text() or "" for page in reader.pages)
        assert "Wardha_Test_Block" in pdf_text
        assert "S2_EXP_01" in pdf_text
        assert "2.48 ha" in pdf_text
        assert "CAVEAT" in pdf_text
        assert "Provisional satellite reflectance indicator" in pdf_text

        csv_resp = client.post("/api/v1/reports/export?format=csv", json=req_payload)
        assert csv_resp.status_code == 200
        assert csv_resp.headers["content-type"].startswith("text/csv")
        rows = list(csv.reader(io.StringIO(csv_resp.text)))
        metrics = {(r[0], r[1]): r[2] for r in rows if len(r) >= 3}
        assert metrics[("metadata", "scene_id")] == "sentinel2:S2_EXP_01"
        assert metrics[("area", "analyzed_agricultural_area_ha")] == "2.48"
        assert metrics[("area", "reconciliation_ok")] == "True"

        json_resp = client.post("/api/v1/reports/export?format=json", json=req_payload)
        assert json_resp.status_code == 200
        parsed = json.loads(json_resp.text)
        assert parsed["provenance"]["scene_id"] == "sentinel2:S2_EXP_01"
        assert parsed["area_breakdown"]["eligible_pixels"] == 62
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()
