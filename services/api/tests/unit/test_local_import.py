"""Deterministic offline unit tests for local dataset import, validation, security, and restart."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import netCDF4
import numpy as np
import pytest
import rasterio
from fastapi.testclient import TestClient
from rasterio.transform import from_origin

from app.config import Settings
from app.main import create_app
from app.providers.base import MissingRequiredBandsError, ProviderError
from app.providers.local import LocalDatasetProvider
from app.providers.sentinel2 import SENTINEL2_REQUIRED_BANDS


def _write_geotiff(
    path: Path,
    *,
    crs: str | None = "EPSG:32644",
    width: int = 8,
    height: int = 8,
    origin_x: float = 282000.0,
    origin_y: float = 2335000.0,
    pixel_size: float = 20.0,
    value: int = 1200,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = np.full((1, height, width), value, dtype=np.uint16)
    transform = from_origin(origin_x, origin_y, pixel_size, pixel_size)
    profile: dict[str, Any] = {
        "driver": "GTiff",
        "height": height,
        "width": width,
        "count": 1,
        "dtype": "uint16",
        "transform": transform,
        "nodata": 0,
    }
    if crs is not None:
        profile["crs"] = crs
    with rasterio.open(path, "w", **profile) as dst:
        dst.write(data)


def _create_sentinel2_dir(base: Path, *, bands: tuple[str, ...] = SENTINEL2_REQUIRED_BANDS) -> Path:
    base.mkdir(parents=True, exist_ok=True)
    band_map: dict[str, str] = {}
    for idx, band in enumerate(bands):
        fname = f"{band}.tif"
        _write_geotiff(base / fname, value=4 if band == "SCL" else 1000 + idx * 50)
        band_map[band] = fname
    manifest = {
        "sensor": "sentinel2",
        "collection_id": "sentinel-2-l2a",
        "source_item_id": "S2B_LOCAL_TEST_01",
        "product": "S2MSI2A",
        "version": "05.11",
        "acquired_at": "2026-01-15T05:20:49Z",
        "crs": "EPSG:32644",
        "scale": 0.0001,
        "offset": -0.1,
        "nodata": 0,
        "bands": band_map,
    }
    (base / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return base


def _create_emit_nc(
    path: Path,
    *,
    include_glt: bool = True,
    include_wavelengths: bool = True,
    include_time: bool = True,
    valid_coords: bool = True,
) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with netCDF4.Dataset(path, "w") as ds:
        ds.createDimension("downtrack", 4)
        ds.createDimension("crosstrack", 4)
        ds.createDimension("bands", 5)
        ds.granule_id = "EMIT_L2A_RFL_001_LOCAL_TEST"
        if include_time:
            ds.time_coverage_start = "2023-01-27T08:51:28+00:00"

        rfl = ds.createVariable(
            "reflectance",
            "f4",
            ("downtrack", "crosstrack", "bands"),
            fill_value=-9999.0,
        )
        rfl[:] = np.full((4, 4, 5), 0.25, dtype=np.float32)

        bp = ds.createGroup("sensor_band_parameters")
        if include_wavelengths:
            wl = bp.createVariable("wavelengths", "f4", ("bands",))
            wl[:] = np.array([450.0, 560.0, 665.0, 842.0, 1610.0], dtype=np.float32)

        loc = ds.createGroup("location")
        if include_glt:
            gx = loc.createVariable("glt_x", "i4", ("downtrack", "crosstrack"))
            gy = loc.createVariable("glt_y", "i4", ("downtrack", "crosstrack"))
            gx[:] = np.ones((4, 4), dtype=np.int32)
            gy[:] = np.ones((4, 4), dtype=np.int32)
        lon = loc.createVariable("lon", "f4", ("downtrack", "crosstrack"))
        lat = loc.createVariable("lat", "f4", ("downtrack", "crosstrack"))
        if valid_coords:
            lon[:] = np.linspace(75.5, 75.6, 16, dtype=np.float32).reshape(4, 4)
            lat[:] = np.linspace(30.7, 30.8, 16, dtype=np.float32).reshape(4, 4)
        else:
            lon[:] = np.full((4, 4), 999.0, dtype=np.float32)
            lat[:] = np.full((4, 4), 999.0, dtype=np.float32)
    return path


@pytest.mark.unit
def test_local_import_sentinel2_manifest_and_stac_item_with_checksums(tmp_path: Path) -> None:
    scene_dir = _create_sentinel2_dir(tmp_path / "s2_manifest")
    settings = Settings(_env_file=None, data_dir=tmp_path)
    provider = LocalDatasetProvider(settings)

    record, warnings = provider.import_dataset(scene_dir)
    assert warnings == []
    assert record.acquisition_mode == "local"
    assert record.status == "fetched_raw"
    assert record.crs == "EPSG:32644"
    assert record.acquired_at.isoformat() == "2026-01-15T05:20:49+00:00"
    assert len(record.assets) == 13
    assert all(a.sha256 and len(a.sha256) == 64 for a in record.assets)
    assert record.scale_offset["reflectance"] == {"scale": 0.0001, "offset": -0.1}

    # Local STAC Item GeoJSON Feature
    stac_dir = _create_sentinel2_dir(tmp_path / "s2_stac")
    (stac_dir / "manifest.json").unlink()
    stac_item = {
        "type": "Feature",
        "id": "S2B_STAC_LOCAL_02",
        "collection": "sentinel-2-l2a",
        "bbox": [78.89, 21.09, 78.92, 21.12],
        "geometry": {
            "type": "Polygon",
            "coordinates": [
                [[78.89, 21.09], [78.92, 21.09], [78.92, 21.12], [78.89, 21.12], [78.89, 21.09]]
            ],
        },
        "properties": {"datetime": "2026-01-16T05:20:49Z", "proj:epsg": 32644},
        "assets": {
            b: {"href": f"{b}.tif", "eo:bands": [{"name": b}]}
            for b in SENTINEL2_REQUIRED_BANDS
        },
    }
    (stac_dir / "stac-item.json").write_text(json.dumps(stac_item), encoding="utf-8")
    stac_rec, _ = provider.import_dataset(stac_dir)
    assert stac_rec.source_item_id == "S2B_STAC_LOCAL_02"
    assert stac_rec.acquisition_mode == "local"


@pytest.mark.unit
def test_local_import_emit_nc_and_validation_failures(tmp_path: Path) -> None:
    settings = Settings(_env_file=None, data_dir=tmp_path)
    provider = LocalDatasetProvider(settings)

    valid_nc = _create_emit_nc(tmp_path / "emit" / "EMIT_L2A_RFL_001.nc")
    rec, warnings = provider.import_dataset(valid_nc)
    assert rec.sensor == "emit"
    assert rec.acquisition_mode == "local"
    assert rec.status == "fetched_raw"
    assert "450.0-1610.0 nm" in rec.bands[0]
    assert len(warnings) == 1  # companion MASK note

    no_glt = _create_emit_nc(tmp_path / "emit_bad" / "no_glt.nc", include_glt=False)
    with pytest.raises(ProviderError) as exc_glt:
        provider.import_dataset(no_glt)
    assert exc_glt.value.error_code == "MISSING_EMIT_GLT"

    no_wl = _create_emit_nc(tmp_path / "emit_bad" / "no_wl.nc", include_wavelengths=False)
    with pytest.raises(ProviderError) as exc_wl:
        provider.import_dataset(no_wl)
    assert exc_wl.value.error_code == "MISSING_EMIT_WAVELENGTHS"

    no_time = _create_emit_nc(tmp_path / "emit_bad" / "no_time.nc", include_time=False)
    with pytest.raises(ProviderError) as exc_time:
        provider.import_dataset(no_time)
    assert exc_time.value.error_code == "MISSING_ACQUISITION_TIME"

    bad_geo = _create_emit_nc(tmp_path / "emit_bad" / "bad_geo.nc", valid_coords=False)
    with pytest.raises(ProviderError) as exc_geo:
        provider.import_dataset(bad_geo)
    assert exc_geo.value.error_code == "INVALID_GEOLOCATION"

    corrupt_nc = tmp_path / "emit_bad" / "corrupt.nc"
    corrupt_nc.write_bytes(b"not-a-netcdf-file")
    with pytest.raises(ProviderError) as exc_corrupt:
        provider.import_dataset(corrupt_nc)
    assert exc_corrupt.value.error_code == "CORRUPT_NETCDF_FILE"


@pytest.mark.unit
def test_local_import_rejects_missing_scl_bad_crs_corrupt_tif_and_empty_dir(tmp_path: Path) -> None:
    settings = Settings(_env_file=None, data_dir=tmp_path)
    provider = LocalDatasetProvider(settings)

    no_scl = _create_sentinel2_dir(
        tmp_path / "no_scl",
        bands=tuple(b for b in SENTINEL2_REQUIRED_BANDS if b != "SCL"),
    )
    with pytest.raises(MissingRequiredBandsError):
        provider.import_dataset(no_scl)

    bad_crs_dir = _create_sentinel2_dir(tmp_path / "missing_crs")
    _write_geotiff(bad_crs_dir / "B04.tif", crs=None)
    with pytest.raises(ProviderError) as exc_crs:
        provider.import_dataset(bad_crs_dir)
    assert exc_crs.value.error_code == "MISSING_CRS"

    mismatch_dir = _create_sentinel2_dir(tmp_path / "crs_mismatch")
    _write_geotiff(mismatch_dir / "B08.tif", crs="EPSG:32643")
    with pytest.raises(ProviderError) as exc_mismatch:
        provider.import_dataset(mismatch_dir)
    assert exc_mismatch.value.error_code == "CRS_MISMATCH"

    corrupt_dir = _create_sentinel2_dir(tmp_path / "corrupt_tif")
    (corrupt_dir / "B02.tif").write_bytes(b"corrupt-tiff-bytes")
    with pytest.raises(ProviderError) as exc_corrupt:
        provider.import_dataset(corrupt_dir)
    assert exc_corrupt.value.error_code == "CORRUPT_RASTER_FILE"

    empty_dir = tmp_path / "empty_folder"
    empty_dir.mkdir()
    with pytest.raises(ProviderError) as exc_empty:
        provider.import_dataset(empty_dir)
    assert exc_empty.value.error_code == "MISSING_MANIFEST"


@pytest.mark.unit
def test_local_import_rejects_path_escape_untrusted_url_and_disjoint_bbox(tmp_path: Path) -> None:
    data_root = tmp_path / "data"
    outside_root = tmp_path / "outside"
    data_root.mkdir()
    outside_root.mkdir()
    (outside_root / "secret.json").write_text("{}", encoding="utf-8")

    settings = Settings(_env_file=None, data_dir=data_root)
    provider = LocalDatasetProvider(settings)

    with pytest.raises(ProviderError) as exc_outside:
        provider.import_dataset(outside_root / "secret.json")
    assert exc_outside.value.error_code == "PATH_NOT_ALLOWED"

    with pytest.raises(ProviderError) as exc_url:
        provider.import_dataset("https://example.invalid/manifest.json")
    assert exc_url.value.error_code == "UNTRUSTED_URL_REJECTED"

    escape_dir = _create_sentinel2_dir(data_root / "escape_scene")
    _write_geotiff(data_root / "outside_band.tif")
    mf = json.loads((escape_dir / "manifest.json").read_text(encoding="utf-8"))
    mf["bands"]["B04"] = "../outside_band.tif"
    (escape_dir / "manifest.json").write_text(json.dumps(mf), encoding="utf-8")
    with pytest.raises(ProviderError) as exc_escape:
        provider.import_dataset(escape_dir)
    assert exc_escape.value.error_code == "PATH_ESCAPE_DENIED"

    disjoint_dir = _create_sentinel2_dir(data_root / "disjoint_scene")
    mf_disjoint = json.loads((disjoint_dir / "manifest.json").read_text(encoding="utf-8"))
    mf_disjoint["bbox"] = [0.0, 0.0, 0.1, 0.1]
    (disjoint_dir / "manifest.json").write_text(json.dumps(mf_disjoint), encoding="utf-8")
    with pytest.raises(ProviderError) as exc_geo:
        provider.import_dataset(disjoint_dir)
    assert exc_geo.value.error_code == "GEOLOCATION_MISMATCH"


@pytest.mark.unit
def test_local_import_partial_coverage_idempotency_upload_and_restart_recovery(
    tmp_path: Path,
) -> None:
    scene_dir = _create_sentinel2_dir(tmp_path / "raw" / "s2_scene")
    settings = Settings(_env_file=None, data_dir=tmp_path)

    app1 = create_app(settings)
    client1 = TestClient(app1)

    # Larger AOI than 8x8 20m raster -> partial_coverage
    resp1 = client1.post(
        "/api/v1/ingestion/import",
        json={
            "input_path": str(scene_dir),
            "aoi": {"bbox": [78.8, 21.0, 79.0, 21.2]},
        },
    )
    assert resp1.status_code == 200
    body1 = resp1.json()
    assert body1["created"] is True
    assert body1["scene"]["status"] == "partial_coverage"
    assert body1["scene"]["fully_covers_aoi"] is False

    # Re-importing the same dataset is idempotent (created=False, total=1)
    resp2 = client1.post(
        "/api/v1/ingestion/import",
        json={"input_path": str(scene_dir)},
    )
    assert resp2.status_code == 200
    assert resp2.json()["created"] is False
    assert client1.get("/api/v1/scenes?acquisition_mode=local").json()["total"] == 1
    assert client1.get("/readyz").json()["status"] == "ready"

    # Simulate app restart with a fresh FastAPI instance pointing at same SQLite registry
    app1.state.registry.close()
    app2 = create_app(settings)
    client2 = TestClient(app2)
    listed = client2.get("/api/v1/scenes").json()
    assert listed["total"] == 1
    assert listed["items"][0]["scene_id"] == "sentinel2:S2B_LOCAL_TEST_01"

    # Safe upload validation (reject disallowed file type)
    bad_upload = client2.post(
        "/api/v1/ingestion/import/upload",
        files=[("files", ("payload.exe", b"mz"))],
    )
    assert bad_upload.status_code == 422
    assert bad_upload.json()["detail"]["error_code"] == "UNSUPPORTED_FILE_TYPE"

    # Valid upload of EMIT NetCDF
    emit_bytes_path = _create_emit_nc(tmp_path / "tmp_emit_upload.nc")
    ok_upload = client2.post(
        "/api/v1/ingestion/import/upload",
        files=[("files", ("emit_upload.nc", emit_bytes_path.read_bytes()))],
    )
    assert ok_upload.status_code == 200
    assert ok_upload.json()["scene"]["sensor"] == "emit"
    app2.state.registry.close()
