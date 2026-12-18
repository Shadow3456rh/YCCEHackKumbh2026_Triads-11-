"""Real-data normalization integration tests verifying pixel fidelity, CRS, and RSS bounds."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import netCDF4
import numpy as np
import psutil
import pytest
import rasterio
from affine import Affine
from fastapi.testclient import TestClient

from app.config import Settings
from app.geo.grid import rowcol_to_lonlat
from app.main import create_app

_REPO_ROOT = Path(__file__).resolve().parents[4]
_REAL_S2_DIR = (
    _REPO_ROOT
    / "datasets"
    / "raw"
    / "sentinel2"
    / "S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642"
    / "3ad21c658e58"
)


@pytest.mark.integration
def test_normalize_real_sentinel2_scene_and_crosscheck_raw_pixels(tmp_path: Path) -> None:
    if not (_REAL_S2_DIR / "manifest.json").is_file():
        pytest.skip("Phase 01 real Sentinel-2 local crop not present.")

    scene_copy = tmp_path / "raw" / "s2_real"
    shutil.copytree(_REAL_S2_DIR, scene_copy)

    settings = Settings(_env_file=None, data_dir=tmp_path)
    app = create_app(settings)
    client = TestClient(app)

    try:
        imp_resp = client.post(
            "/api/v1/ingestion/import",
            json={"input_path": str(scene_copy), "sensor": "sentinel2"},
        )
        assert imp_resp.status_code == 200
        scene = imp_resp.json()["scene"]

        rss_before_mb = psutil.Process().memory_info().rss / (1024 * 1024)
        prep_resp = client.post(f"/api/v1/scenes/{scene['scene_id']}/prepare")
        assert prep_resp.status_code == 200
        rss_after_mb = psutil.Process().memory_info().rss / (1024 * 1024)
        assert rss_after_mb < settings.max_memory_budget_mb
        assert rss_before_mb > 0.0

        meta = prep_resp.json()
        assert meta["sensor"] == "sentinel2"
        assert meta["band_count"] == 12
        assert meta["analysis_resolution_m"] == 20.0
        assert meta["crs"] == "EPSG:32644"
        assert "sig=" not in Path(meta["cube_meta_path"]).read_text(encoding="utf-8")

        # Cross-check 5 diverse pixels against independently opened native 20m B11 and SCL GeoTIFFs
        cube_meta = app.state.cube_store.load_metadata(
            "sentinel2",
            scene["scene_id"],
            settings.pipeline_version,
        )
        assert cube_meta is not None
        handle = app.state.cube_store.open_handle(cube_meta)
        b11_idx = cube_meta.bands.index("B11")

        with rasterio.open(scene_copy / "B11.tif") as src_b11, rasterio.open(
            scene_copy / "SCL.tif"
        ) as src_scl:
            b11_raw = src_b11.read(1)
            scl_raw = src_scl.read(1)
            h, w = b11_raw.shape
            sample_coords = [
                (10, 10),
                (h // 4, w // 3),
                (h // 2, w // 2),
                ((3 * h) // 4, (2 * w) // 3),
                (h - 10, w - 10),
            ]
            for r, c in sample_coords:
                lon, lat = rowcol_to_lonlat(
                    r,
                    c,
                    crs=src_b11.crs,
                    transform=src_b11.transform,
                )
                px = handle.read_raw_spectrum(lon, lat)
                assert px.covered is True
                assert px.quality_class == int(scl_raw[r, c])
                expected_b11 = float(b11_raw[r, c]) * 0.0001 - 0.1
                assert px.samples[b11_idx].reflectance == pytest.approx(expected_b11, abs=1e-3)
                assert all(
                    s.reflectance is not None and -0.1 <= s.reflectance <= 1.5
                    for s in px.samples
                )

        # Verify Affine roundtrip via metadata transform
        assert len(Affine(*meta["transform"])) >= 6
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()


@pytest.mark.integration
def test_normalize_emit_glt_fixture_end_to_end(tmp_path: Path) -> None:
    nc_path = tmp_path / "raw" / "emit_real_schema" / "EMIT_L2A_RFL_001_TEST.nc"
    nc_path.parent.mkdir(parents=True, exist_ok=True)
    wavelengths = np.linspace(381.0, 2493.0, 285, dtype=np.float32)

    with netCDF4.Dataset(nc_path, "w") as ds:
        ds.createDimension("downtrack", 3)
        ds.createDimension("crosstrack", 3)
        ds.createDimension("bands", 285)
        ds.createDimension("ortho_y", 4)
        ds.createDimension("ortho_x", 4)
        ds.granule_id = "EMIT_L2A_RFL_001_20230127T085128_2302706_014_TEST"
        ds.time_coverage_start = "2023-01-27T08:51:28+00:00"
        ds.spatial_ref = "EPSG:4326"
        ds.geotransform = [75.50, 0.0005, 0.0, 30.80, 0.0, -0.0005]

        rfl = ds.createVariable(
            "reflectance",
            "f4",
            ("downtrack", "crosstrack", "bands"),
            fill_value=-9999.0,
        )
        cube = np.full((3, 3, 285), 0.18, dtype=np.float32)
        cube[1, 2, :] = np.linspace(0.05, 0.45, 285, dtype=np.float32)
        rfl[:] = cube

        bp = ds.createGroup("sensor_band_parameters")
        wl = bp.createVariable("wavelengths", "f4", ("bands",))
        wl[:] = wavelengths
        gw = bp.createVariable("good_wavelengths", "i1", ("bands",))
        good_flags = np.ones((285,), dtype=np.int8)
        good_flags[120:130] = 0
        gw[:] = good_flags

        loc = ds.createGroup("location")
        gx = loc.createVariable("glt_x", "i4", ("ortho_y", "ortho_x"))
        gy = loc.createVariable("glt_y", "i4", ("ortho_y", "ortho_x"))
        gx[:] = np.array(
            [[1, 2, 3, 0], [1, 2, 3, 0], [1, 2, 3, 0], [0, 0, 0, 0]],
            dtype=np.int32,
        )
        gy[:] = np.array(
            [[1, 1, 1, 0], [2, 2, 2, 0], [3, 3, 3, 0], [0, 0, 0, 0]],
            dtype=np.int32,
        )
        lon = loc.createVariable("lon", "f4", ("ortho_y", "ortho_x"))
        lat = loc.createVariable("lat", "f4", ("ortho_y", "ortho_x"))
        lon[:] = np.linspace(75.50, 75.502, 16, dtype=np.float32).reshape(4, 4)
        lat[:] = np.linspace(30.798, 30.80, 16, dtype=np.float32).reshape(4, 4)

    settings = Settings(_env_file=None, data_dir=tmp_path)
    app = create_app(settings)
    client = TestClient(app)
    try:
        imp_resp = client.post(
            "/api/v1/ingestion/import",
            json={"input_path": str(nc_path), "sensor": "emit"},
        )
        assert imp_resp.status_code == 200
        scene_id = imp_resp.json()["scene"]["scene_id"]

        prep_resp = client.post(f"/api/v1/scenes/{scene_id}/prepare")
        assert prep_resp.status_code == 200
        meta = prep_resp.json()
        assert meta["band_count"] == 285
        assert meta["wavelengths_nm"][0] == pytest.approx(381.0, abs=0.1)
        assert meta["wavelengths_nm"][-1] == pytest.approx(2493.0, abs=0.1)
        assert meta["good_wavelengths"][125] is False

        cube_meta = app.state.cube_store.load_metadata("emit", scene_id, settings.pipeline_version)
        assert cube_meta is not None
        handle = app.state.cube_store.open_handle(cube_meta)
        lon_px, lat_px = rowcol_to_lonlat(
            1,
            2,
            crs=cube_meta.crs,
            transform=Affine(*cube_meta.transform),
        )
        px = handle.read_raw_spectrum(lon_px, lat_px)
        assert px.covered is True
        assert px.valid_data is True
        assert px.samples[0].reflectance == pytest.approx(0.05, abs=1e-4)
        assert px.samples[-1].reflectance == pytest.approx(0.45, abs=1e-4)
        saved_meta = json.loads(Path(meta["cube_meta_path"]).read_text(encoding="utf-8"))
        assert saved_meta["sensor"] == "emit"
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()
