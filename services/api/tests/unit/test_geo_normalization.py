"""Deterministic offline unit tests for calibration, grid math, GLT, and normalization."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import netCDF4
import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from app.config import Settings
from app.geo.calibration import (
    calibrate_reflectance,
    parse_processing_baseline,
    resolve_sentinel2_calibration,
)
from app.geo.emit_glt import (
    build_emit_xarray,
    load_and_orthorectify_emit,
    orthorectify_emit_with_glt,
)
from app.geo.grid import (
    align_same_sensor_grids,
    build_target_grid,
    lonlat_to_rowcol,
    reproject_array_to_grid,
    rowcol_to_lonlat,
)
from app.geo.normalizer import SceneNormalizer
from app.providers.base import ProviderError
from app.providers.local import LocalDatasetProvider
from app.providers.sentinel2 import SENTINEL2_NATIVE_RESOLUTIONS_M, SENTINEL2_REQUIRED_BANDS
from app.registry.store import RegistryStore
from app.storage.cube_store import CubeStore


def _write_band(
    path: Path,
    data: np.ndarray,
    *,
    origin_x: float = 282000.0,
    origin_y: float = 2335000.0,
    res_m: float = 20.0,
    crs: str = "EPSG:32644",
    nodata: int = 0,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=data.shape[0],
        width=data.shape[1],
        count=1,
        dtype=str(data.dtype),
        crs=crs,
        transform=from_origin(origin_x, origin_y, res_m, res_m),
        nodata=nodata,
    ) as dst:
        dst.write(data, 1)


@pytest.mark.unit
def test_calibration_baseline_nodata_and_real_zero() -> None:
    assert parse_processing_baseline("05.11") == pytest.approx(5.11)
    assert parse_processing_baseline("N0301") == pytest.approx(3.01)

    cal_pb5 = resolve_sentinel2_calibration(version="05.11", dtype=np.uint16)
    assert cal_pb5.scale == pytest.approx(0.0001)
    assert cal_pb5.offset == pytest.approx(-0.1)

    cal_pb3 = resolve_sentinel2_calibration(version="03.01", dtype=np.uint16)
    assert cal_pb3.scale == pytest.approx(0.0001)
    assert cal_pb3.offset == pytest.approx(0.0)

    # Avoid double-applying offsets on float32 or GDAL-scaled inputs
    cal_float = resolve_sentinel2_calibration(version="05.11", dtype=np.float32)
    assert cal_float.already_calibrated is True
    assert cal_float.offset == pytest.approx(0.0)

    cal_gdal = resolve_sentinel2_calibration(
        version="05.11",
        dtype=np.uint16,
        gdal_scale=0.0001,
        gdal_offset=-0.1,
    )
    assert cal_gdal.source_note == "GDAL raster metadata scale/offset"

    # Keep NoData (0) distinct from real zero reflectance (DN=1000 -> 0.0)
    raw = np.array([[0, 1000, 2500]], dtype=np.uint16)
    refl, valid = calibrate_reflectance(raw, nodata=0, scale=0.0001, offset=-0.1)
    assert not valid[0, 0]
    assert np.isnan(refl[0, 0])
    assert valid[0, 1]
    assert refl[0, 1] == pytest.approx(0.0, abs=1e-6)
    assert refl[0, 2] == pytest.approx(0.15, abs=1e-6)


@pytest.mark.unit
def test_nearest_categorical_resampling_preserves_scl_classes() -> None:
    scl_src = np.array(
        [
            [4, 4, 9, 9],
            [4, 5, 9, 9],
            [3, 3, 5, 5],
            [3, 3, 5, 5],
        ],
        dtype=np.uint8,
    )
    src_transform = from_origin(282000.0, 2335000.0, 10.0, 10.0)
    dst_grid = build_target_grid(
        bounds=(282000.0, 2334960.0, 282040.0, 2335000.0),
        crs="EPSG:32644",
        resolution_m=20.0,
    )
    out = reproject_array_to_grid(
        scl_src,
        src_crs="EPSG:32644",
        src_transform=src_transform,
        dst_grid=dst_grid,
        categorical=True,
        src_nodata=0,
        dst_nodata=0,
    )
    assert out.dtype == np.uint8
    assert set(np.unique(out).tolist()) <= {3, 4, 5, 9}


@pytest.mark.unit
def test_emit_1based_glt_valid_invalid_and_already_orthorectified(tmp_path: Path) -> None:
    # Raw (2 rows x 3 cols x 2 bands)
    raw = np.array(
        [
            [[0.11, 0.21], [0.12, 0.22], [-9999.0, -9999.0]],
            [[0.21, 0.31], [0.22, 0.32], [0.23, 0.33]],
        ],
        dtype=np.float32,
    )
    # 1-based GLT: (0,0)->(1,2); (0,1)->0 invalid; (1,0)->OOB; (1,1)->fill
    glt_x = np.array([[2, 0], [99, 3]], dtype=np.int32)
    glt_y = np.array([[1, 0], [1, 1]], dtype=np.int32)

    ortho, valid = orthorectify_emit_with_glt(raw, glt_x, glt_y, fill_value=-9999.0)
    assert valid[0, 0] == 1
    assert ortho[0, 0, 0] == pytest.approx(0.12)
    assert valid[0, 1] == 0 and np.isnan(ortho[0, 1, 0])
    assert valid[1, 0] == 0 and np.isnan(ortho[1, 0, 0])
    assert valid[1, 1] == 0 and np.isnan(ortho[1, 1, 0])

    da = build_emit_xarray(
        ortho,
        wavelengths_nm=[450.0, 850.0],
        acquired_at=datetime(2023, 1, 27, 8, 51, 28, tzinfo=UTC),
        crs=rasterio.crs.CRS.from_epsg(4326),
        transform=from_origin(75.5, 30.8, 0.0005, 0.0005),
    )
    assert da.dims == ("time", "y", "x", "band")
    assert da.rio.crs.to_epsg() == 4326

    # Already-orthorectified EMIT NetCDF should skip GLT reprojection
    ortho_nc = tmp_path / "already_ortho_emit.nc"
    with netCDF4.Dataset(ortho_nc, "w") as ds:
        ds.createDimension("y", 2)
        ds.createDimension("x", 2)
        ds.createDimension("bands", 2)
        ds.already_orthorectified = 1
        ds.spatial_ref = "EPSG:4326"
        ds.geotransform = [75.5, 0.0005, 0.0, 30.8, 0.0, -0.0005]
        rfl = ds.createVariable("reflectance", "f4", ("y", "x", "bands"), fill_value=-9999.0)
        rfl[:] = np.full((2, 2, 2), 0.35, dtype=np.float32)
        bp = ds.createGroup("sensor_band_parameters")
        wl = bp.createVariable("wavelengths", "f4", ("bands",))
        wl[:] = np.array([500.0, 800.0], dtype=np.float32)

    res = load_and_orthorectify_emit(ortho_nc)
    assert res.already_orthorectified is True
    assert res.reflectance_bip[0, 0, 0] == pytest.approx(0.35)


@pytest.mark.unit
def test_coordinate_roundtrip_outside_coverage_and_grid_alignment() -> None:
    grid = build_target_grid(
        bounds=(282000.0, 2334800.0, 282200.0, 2335000.0),
        crs="EPSG:32644",
        resolution_m=20.0,
    )
    for r, c in [(0, 0), (4, 7), (grid.height - 1, grid.width - 1)]:
        lon, lat = rowcol_to_lonlat(r, c, crs=grid.crs, transform=grid.transform)
        mapped = lonlat_to_rowcol(
            lon,
            lat,
            crs=grid.crs,
            transform=grid.transform,
            width=grid.width,
            height=grid.height,
        )
        assert mapped.covered is True
        assert (mapped.row, mapped.col) == (r, c)

    outside = lonlat_to_rowcol(
        10.0,
        10.0,
        crs=grid.crs,
        transform=grid.transform,
        width=grid.width,
        height=grid.height,
    )
    assert outside.covered is False
    assert outside.reason == "OUTSIDE_SCENE_EXTENT"

    grid2 = build_target_grid(
        bounds=(282100.0, 2334900.0, 282300.0, 2335100.0),
        crs="EPSG:32644",
        resolution_m=20.0,
    )
    aligned = align_same_sensor_grids([grid, grid2])
    assert aligned.bounds == (282100.0, 2334900.0, 282200.0, 2335000.0)

    disjoint = build_target_grid(
        bounds=(290000.0, 2340000.0, 290200.0, 2340200.0),
        crs="EPSG:32644",
        resolution_m=20.0,
    )
    with pytest.raises(ProviderError) as exc_overlap:
        align_same_sensor_grids([grid, disjoint])
    assert exc_overlap.value.error_code == "NO_SPATIAL_OVERLAP"


@pytest.mark.unit
def test_mixed_resolution_normalization_memory_budget_and_rejected_pixel_spectrum(
    tmp_path: Path,
) -> None:
    scene_dir = tmp_path / "raw" / "mixed_s2"
    band_map: dict[str, str] = {}
    # Create 120m x 120m extent: 10m=12x12, 20m=6x6, 60m=2x2
    for band in SENTINEL2_REQUIRED_BANDS:
        res = SENTINEL2_NATIVE_RESOLUTIONS_M[band]
        dim = int(120 / res)
        if band == "SCL":
            arr = np.full((dim, dim), 4, dtype=np.uint8)
            arr[0, 0] = 9  # High-probability cloud pixel at top-left
        else:
            arr = np.full((dim, dim), 2500, dtype=np.uint16)
        _write_band(scene_dir / f"{band}.tif", arr, res_m=res, nodata=0)
        band_map[band] = f"{band}.tif"

    manifest = {
        "sensor": "sentinel2",
        "source_item_id": "S2B_MIXED_RES_01",
        "version": "05.11",
        "acquired_at": "2026-01-15T05:20:49Z",
        "crs": "EPSG:32644",
        "scale": 0.0001,
        "offset": -0.1,
        "nodata": 0,
        "bands": band_map,
    }
    (scene_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    settings = Settings(_env_file=None, data_dir=tmp_path)
    registry = RegistryStore(tmp_path / "registry" / "spectraearth.sqlite")
    cube_store = CubeStore(tmp_path)
    try:
        local_provider = LocalDatasetProvider(settings)
        rec, _ = local_provider.import_dataset(scene_dir)
        registry.upsert_scene(rec)

        # Enforce memory budget rejection when budget is impossibly small
        tight_settings = Settings(_env_file=None, data_dir=tmp_path, max_memory_budget_mb=0)
        tight_normalizer = SceneNormalizer(tight_settings, registry, cube_store)
        with pytest.raises(ProviderError) as exc_mem:
            tight_normalizer.normalize_scene(rec.scene_id)
        assert exc_mem.value.error_code == "MEMORY_BUDGET_EXCEEDED"

        normalizer = SceneNormalizer(settings, registry, cube_store)
        meta = normalizer.normalize_scene(rec.scene_id)
        assert meta.width == 6 and meta.height == 6 and meta.band_count == 12
        assert meta.analysis_resolution_m == 20.0
        assert meta.native_resolutions_m["B04"] == 10.0
        assert meta.native_resolutions_m["B01"] == 60.0

        # Cloud pixel (row=0, col=0) still returns raw calibrated reflectance (~0.15)
        handle = cube_store.open_handle(meta)
        lon, lat = rowcol_to_lonlat(
            0,
            0,
            crs=meta.crs,
            transform=rasterio.Affine(*meta.transform),
        )
        raw_px = handle.read_raw_spectrum(lon, lat)
        assert raw_px.covered is True
        assert raw_px.quality_class == 9
        assert raw_px.quality_label == "Cloud High Probability"
        assert raw_px.valid_data is True
        assert len(raw_px.samples) == 12
        assert raw_px.samples[3].band_id == "B04"
        assert raw_px.samples[3].reflectance == pytest.approx(0.15, abs=1e-4)
    finally:
        cube_store.close_all()
        registry.close()
