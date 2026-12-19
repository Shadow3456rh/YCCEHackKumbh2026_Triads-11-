"""Sensor-specific geospatial normalization engine operating on canonical SceneRecords."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pyproj
import rasterio
from rasterio.crs import CRS
from rasterio.windows import Window, from_bounds

from app.config import Settings
from app.geo.calibration import (
    calibrate_reflectance,
    get_sentinel2_band_centers_nm,
    get_sentinel2_spectral_bands,
    resolve_sentinel2_calibration,
)
from app.geo.emit_glt import load_and_orthorectify_emit
from app.geo.grid import build_target_grid, reproject_array_to_grid
from app.providers.base import ProviderError
from app.registry.store import RegistryStore
from app.schemas.cubes import NormalizedCubeMetadata
from app.schemas.scenes import AOIInput, AssetReference, SceneRecord
from app.storage.cube_store import CubeStore


def _bounds_to_wgs84(
    bounds: tuple[float, float, float, float],
    crs: CRS,
) -> tuple[float, float, float, float]:
    if crs.to_epsg() == 4326:
        return bounds
    transformer = pyproj.Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    xs, ys = transformer.transform(
        [bounds[0], bounds[2], bounds[0], bounds[2]],
        [bounds[1], bounds[1], bounds[3], bounds[3]],
    )
    return (float(min(xs)), float(min(ys)), float(max(xs)), float(max(ys)))


def _check_cube_memory(height: int, width: int, bands: int, budget_mb: int) -> None:
    est_bytes = height * width * bands * 4
    if est_bytes > budget_mb * 1024 * 1024:
        raise ProviderError(
            f"Target normalized cube ({est_bytes / (1024 * 1024):.1f} MB) exceeds "
            f"memory budget ({budget_mb} MB).",
            error_code="MEMORY_BUDGET_EXCEEDED",
            retryable=False,
        )


class SceneNormalizer:
    """Produces spatially aligned, calibrated reflectance cubes and quality masks."""

    def __init__(
        self,
        settings: Settings,
        registry: RegistryStore,
        cube_store: CubeStore,
    ) -> None:
        self._settings = settings
        self._registry = registry
        self._cube_store = cube_store

    def normalize_scene(
        self,
        scene_id: str,
        *,
        aoi: AOIInput | None = None,
        force: bool = False,
    ) -> NormalizedCubeMetadata:
        record = self._registry.get_scene(scene_id)
        if record is None:
            raise ProviderError(
                f"Scene '{scene_id}' not found in registry.",
                error_code="SCENE_NOT_FOUND",
                retryable=False,
            )

        if not force and aoi is None:
            existing = self._cube_store.load_metadata(
                record.sensor,
                record.scene_id,
                self._settings.pipeline_version,
            )
            if existing is not None:
                return existing

        if record.sensor == "sentinel2":
            meta = self._normalize_sentinel2(record, aoi=aoi)
        elif record.sensor == "landsat":
            meta = self._normalize_landsat(record, aoi=aoi)
        else:
            meta = self._normalize_emit(record, aoi=aoi)

        rel_cube = str(Path(meta.cube_meta_path).relative_to(self._settings.data_dir.resolve()))
        derived_id = f"derived:{rel_cube}"
        artifacts = list(record.local_artifact_ids)
        if derived_id not in artifacts:
            artifacts.append(derived_id)
        updated_record = record.model_copy(
            update={
                "local_artifact_ids": artifacts,
                "is_derived_crop": record.is_derived_crop or (aoi is not None),
            }
        )
        self._registry.upsert_scene(updated_record)
        return meta

    def _normalize_sentinel2(
        self,
        record: SceneRecord,
        *,
        aoi: AOIInput | None,
    ) -> NormalizedCubeMetadata:
        asset_by_band: dict[str, AssetReference] = {a.band_id: a for a in record.assets}
        spectral_bands = get_sentinel2_spectral_bands()
        band_centers = get_sentinel2_band_centers_nm()
        required = (*spectral_bands, "SCL")

        missing_files = [
            b for b in required
            if b not in asset_by_band
            or not asset_by_band[b].local_path
            or not Path(asset_by_band[b].local_path or "").is_file()
        ]
        if missing_files:
            raise ProviderError(
                f"Scene '{record.scene_id}' missing local files for normalization: "
                f"{', '.join(missing_files)}",
                error_code="MISSING_LOCAL_ASSET",
                retryable=False,
            )

        scl_path = Path(asset_by_band["SCL"].local_path or "")
        with rasterio.open(scl_path) as scl_ref:
            if scl_ref.crs is None:
                raise ProviderError(
                    "SCL raster lacks CRS metadata; cannot orthorectify/align.",
                    error_code="MISSING_CRS",
                    retryable=False,
                )
            ref_crs = scl_ref.crs
            scene_bounds = (
                float(scl_ref.bounds.left),
                float(scl_ref.bounds.bottom),
                float(scl_ref.bounds.right),
                float(scl_ref.bounds.top),
            )

        partial_coverage = record.status == "partial_coverage"
        target_bounds = scene_bounds
        warnings = list(record.quality_warnings)

        if aoi is not None:
            min_lon, min_lat, max_lon, max_lat = aoi.to_bbox()
            transformer = pyproj.Transformer.from_crs("EPSG:4326", ref_crs, always_xy=True)
            xs, ys = transformer.transform(
                [min_lon, max_lon, min_lon, max_lon],
                [min_lat, min_lat, max_lat, max_lat],
            )
            aoi_proj = (min(xs), min(ys), max(xs), max(ys))
            inter = (
                max(scene_bounds[0], aoi_proj[0]),
                max(scene_bounds[1], aoi_proj[1]),
                min(scene_bounds[2], aoi_proj[2]),
                min(scene_bounds[3], aoi_proj[3]),
            )
            if inter[0] >= inter[2] or inter[1] >= inter[3]:
                raise ProviderError(
                    "Requested AOI does not intersect Sentinel-2 scene bounds.",
                    error_code="NO_PIXEL_OVERLAP",
                    retryable=False,
                )
            if (
                aoi_proj[0] < scene_bounds[0]
                or aoi_proj[1] < scene_bounds[1]
                or aoi_proj[2] > scene_bounds[2]
                or aoi_proj[3] > scene_bounds[3]
            ):
                partial_coverage = True
                warnings.append("Requested AOI extends beyond local Sentinel-2 scene bounds.")
            target_bounds = inter

        analysis_res = self._settings.sentinel2_analysis_resolution_m
        target_grid = build_target_grid(
            bounds=target_bounds,
            crs=ref_crs,
            resolution_m=analysis_res,
        )
        _check_cube_memory(
            target_grid.height,
            target_grid.width,
            len(spectral_bands),
            self._settings.max_memory_budget_mb,
        )

        cube_bip = np.full(
            (target_grid.height, target_grid.width, len(spectral_bands)),
            np.nan,
            dtype=np.float32,
        )
        scale_offset_meta: dict[str, dict[str, float]] = {}
        native_res_meta: dict[str, float] = {}
        manifest_cal = record.scale_offset.get("reflectance", {})

        for idx, band_id in enumerate(spectral_bands):
            band_path = Path(asset_by_band[band_id].local_path or "")
            with rasterio.open(band_path) as src:
                if src.crs is None:
                    raise ProviderError(
                        f"Band '{band_id}' lacks CRS metadata.",
                        error_code="MISSING_CRS",
                        retryable=False,
                    )
                src_transformer = pyproj.Transformer.from_crs(ref_crs, src.crs, always_xy=True)
                tb = target_grid.bounds
                b_xs, b_ys = src_transformer.transform(
                    [tb[0], tb[2], tb[0], tb[2]],
                    [tb[1], tb[1], tb[3], tb[3]],
                )
                raw_win = from_bounds(min(b_xs), min(b_ys), max(b_xs), max(b_ys), src.transform)
                pad_win = Window(
                    max(0, int(np.floor(raw_win.col_off)) - 2),
                    max(0, int(np.floor(raw_win.row_off)) - 2),
                    0,
                    0,
                )
                col_end = min(src.width, int(np.ceil(raw_win.col_off + raw_win.width)) + 2)
                row_end = min(src.height, int(np.ceil(raw_win.row_off + raw_win.height)) + 2)
                win = Window(
                    pad_win.col_off,
                    pad_win.row_off,
                    max(1, col_end - pad_win.col_off),
                    max(1, row_end - pad_win.row_off),
                )
                raw_arr = src.read(1, window=win)
                win_transform = src.window_transform(win)
                gdal_scale = float(src.scales[0]) if src.scales else 1.0
                gdal_offset = float(src.offsets[0]) if src.offsets else 0.0
                cal = resolve_sentinel2_calibration(
                    version=record.version,
                    dtype=raw_arr.dtype,
                    gdal_scale=gdal_scale,
                    gdal_offset=gdal_offset,
                    manifest_scale=manifest_cal.get("scale"),
                    manifest_offset=manifest_cal.get("offset"),
                )
                calibrated, _ = calibrate_reflectance(
                    raw_arr,
                    nodata=src.nodata if src.nodata is not None else asset_by_band[band_id].nodata,
                    scale=cal.scale,
                    offset=cal.offset,
                )
                aligned = reproject_array_to_grid(
                    calibrated,
                    src_crs=src.crs,
                    src_transform=win_transform,
                    dst_grid=target_grid,
                    categorical=False,
                )
                cube_bip[:, :, idx] = aligned
                scale_offset_meta[band_id] = {"scale": cal.scale, "offset": cal.offset}
                native_res_meta[band_id] = float(abs(src.transform.a))

        with rasterio.open(scl_path) as scl_src:
            scl_arr = scl_src.read(1)
            scl_aligned = reproject_array_to_grid(
                scl_arr,
                src_crs=scl_src.crs,
                src_transform=scl_src.transform,
                dst_grid=target_grid,
                categorical=True,
                src_nodata=0,
                dst_nodata=0,
            )
            native_res_meta["SCL"] = float(abs(scl_src.transform.a))

        valid_mask = np.isfinite(cube_bip).any(axis=2).astype(np.uint8)
        bbox_wgs84 = _bounds_to_wgs84(target_grid.bounds, target_grid.crs)
        t = target_grid.transform

        meta = NormalizedCubeMetadata(
            scene_id=record.scene_id,
            sensor="sentinel2",
            product=record.product,
            version=record.version,
            acquired_at=record.acquired_at,
            normalized_at=datetime.now(UTC),
            pipeline_version=self._settings.pipeline_version,
            crs=str(target_grid.crs),
            transform=(t.a, t.b, t.c, t.d, t.e, t.f),
            width=target_grid.width,
            height=target_grid.height,
            band_count=len(spectral_bands),
            analysis_resolution_m=analysis_res,
            native_resolutions_m=native_res_meta,
            bands=list(spectral_bands),
            wavelengths_nm=[band_centers[b] for b in spectral_bands],
            good_wavelengths=[True] * len(spectral_bands),
            scale_offset_applied=scale_offset_meta,
            bbox_wgs84=bbox_wgs84,
            partial_coverage=partial_coverage,
            quality_layer="SCL",
            reflectance_mmap_path="",
            quality_tif_path="",
            cube_meta_path="",
            reflectance_sha256="",
            quality_sha256="",
            quality_warnings=warnings,
        )
        return self._cube_store.write_cube(
            metadata=meta,
            reflectance_bip=cube_bip,
            quality_class=scl_aligned,
            valid_mask=valid_mask,
        )

    def _normalize_emit(
        self,
        record: SceneRecord,
        *,
        aoi: AOIInput | None,
    ) -> NormalizedCubeMetadata:
        rfl_asset = next(
            (
                a
                for a in record.assets
                if a.local_path
                and Path(a.local_path).is_file()
                and "_rfl_" in Path(a.local_path).name.lower()
                and "uncert" not in Path(a.local_path).name.lower()
                and "_mask_" not in Path(a.local_path).name.lower()
            ),
            None,
        )
        if rfl_asset is None:
            rfl_asset = next(
                (
                    a
                    for a in record.assets
                    if a.band_id == "EMIT_L2A_RFL"
                    and a.local_path
                    and Path(a.local_path).is_file()
                    and "_mask_" not in Path(a.local_path).name.lower()
                    and "uncert" not in Path(a.local_path).name.lower()
                ),
                None,
            )
        if (
            rfl_asset is None
            or not rfl_asset.local_path
            or not Path(rfl_asset.local_path).is_file()
        ):
            raise ProviderError(
                f"EMIT scene '{record.scene_id}' missing local reflectance NetCDF file.",
                error_code="MISSING_LOCAL_ASSET",
                retryable=False,
            )
        mask_asset = next(
            (
                a
                for a in record.assets
                if a.local_path
                and Path(a.local_path).is_file()
                and "_mask_" in Path(a.local_path).name.lower()
            ),
            None,
        )
        mask_path = (
            Path(mask_asset.local_path)
            if mask_asset and mask_asset.local_path and Path(mask_asset.local_path).is_file()
            else None
        )

        result = load_and_orthorectify_emit(
            Path(rfl_asset.local_path),
            mask_nc_path=mask_path,
            aoi=aoi,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )
        h, w, b = result.reflectance_bip.shape
        t = result.transform
        bounds = (
            min(t.c, t.c + w * t.a),
            min(t.f, t.f + h * t.e),
            max(t.c, t.c + w * t.a),
            max(t.f, t.f + h * t.e),
        )
        bbox_wgs84 = _bounds_to_wgs84(bounds, result.crs)
        band_labels = [f"EMIT_B{idx + 1:03d}" for idx in range(b)]

        meta = NormalizedCubeMetadata(
            scene_id=record.scene_id,
            sensor="emit",
            product=record.product,
            version=record.version,
            acquired_at=record.acquired_at,
            normalized_at=datetime.now(UTC),
            pipeline_version=self._settings.pipeline_version,
            crs=str(result.crs),
            transform=(t.a, t.b, t.c, t.d, t.e, t.f),
            width=w,
            height=h,
            band_count=b,
            analysis_resolution_m=60.0,
            native_resolutions_m={"reflectance": 60.0},
            bands=band_labels,
            wavelengths_nm=result.wavelengths_nm,
            good_wavelengths=result.good_wavelengths,
            scale_offset_applied={"reflectance": {"scale": 1.0, "offset": 0.0}},
            bbox_wgs84=bbox_wgs84,
            partial_coverage=record.status == "partial_coverage",
            quality_layer="EMIT_GLT_MASK",
            reflectance_mmap_path="",
            quality_tif_path="",
            cube_meta_path="",
            reflectance_sha256="",
            quality_sha256="",
            quality_warnings=list(record.quality_warnings) + result.quality_warnings,
        )
        return self._cube_store.write_cube(
            metadata=meta,
            reflectance_bip=result.reflectance_bip,
            quality_class=result.valid_mask,
            valid_mask=result.valid_mask,
        )

    def _normalize_landsat(
        self,
        record: SceneRecord,
        *,
        aoi: AOIInput | None,
    ) -> NormalizedCubeMetadata:
        asset_by_band: dict[str, AssetReference] = {a.band_id: a for a in record.assets}
        spectral_bands = ("B2", "B3", "B4", "B5", "B6", "B7")
        band_centers = {
            "B2": 482.0,
            "B3": 562.0,
            "B4": 655.0,
            "B5": 865.0,
            "B6": 1609.0,
            "B7": 2201.0,
        }
        required = (*spectral_bands, "QA_PIXEL")

        missing_files = [
            b
            for b in required
            if b not in asset_by_band
            or not asset_by_band[b].local_path
            or not Path(asset_by_band[b].local_path or "").is_file()
        ]
        if missing_files:
            raise ProviderError(
                f"Landsat scene '{record.scene_id}' missing local files for normalization: "
                f"{', '.join(missing_files)}",
                error_code="MISSING_LOCAL_ASSET",
                retryable=False,
            )

        qa_path = Path(asset_by_band["QA_PIXEL"].local_path or "")
        with rasterio.open(qa_path) as qa_ref:
            if qa_ref.crs is None:
                raise ProviderError(
                    "Landsat QA_PIXEL raster lacks CRS metadata.",
                    error_code="MISSING_CRS",
                    retryable=False,
                )
            ref_crs = qa_ref.crs
            scene_bounds = (
                float(qa_ref.bounds.left),
                float(qa_ref.bounds.bottom),
                float(qa_ref.bounds.right),
                float(qa_ref.bounds.top),
            )

        partial_coverage = record.status == "partial_coverage"
        target_bounds = scene_bounds
        warnings = list(record.quality_warnings)

        if aoi is not None:
            min_lon, min_lat, max_lon, max_lat = aoi.to_bbox()
            transformer = pyproj.Transformer.from_crs("EPSG:4326", ref_crs, always_xy=True)
            xs, ys = transformer.transform(
                [min_lon, max_lon, min_lon, max_lon],
                [min_lat, min_lat, max_lat, max_lat],
            )
            aoi_proj = (min(xs), min(ys), max(xs), max(ys))
            inter = (
                max(scene_bounds[0], aoi_proj[0]),
                max(scene_bounds[1], aoi_proj[1]),
                min(scene_bounds[2], aoi_proj[2]),
                min(scene_bounds[3], aoi_proj[3]),
            )
            if inter[0] >= inter[2] or inter[1] >= inter[3]:
                raise ProviderError(
                    "Requested AOI does not intersect Landsat scene bounds.",
                    error_code="NO_PIXEL_OVERLAP",
                    retryable=False,
                )
            target_bounds = inter

        analysis_res = 30.0
        target_grid = build_target_grid(
            bounds=target_bounds,
            crs=ref_crs,
            resolution_m=analysis_res,
        )
        _check_cube_memory(
            target_grid.height,
            target_grid.width,
            len(spectral_bands),
            self._settings.max_memory_budget_mb,
        )

        cube_bip = np.full(
            (target_grid.height, target_grid.width, len(spectral_bands)),
            np.nan,
            dtype=np.float32,
        )
        scale = 0.0000275
        offset = -0.2
        native_res_meta: dict[str, float] = {}

        for idx, band_id in enumerate(spectral_bands):
            band_path = Path(asset_by_band[band_id].local_path or "")
            with rasterio.open(band_path) as src:
                if src.crs is None:
                    raise ProviderError(
                        f"Landsat band '{band_id}' lacks CRS metadata.",
                        error_code="MISSING_CRS",
                        retryable=False,
                    )
                src_transformer = pyproj.Transformer.from_crs(ref_crs, src.crs, always_xy=True)
                tb = target_grid.bounds
                b_xs, b_ys = src_transformer.transform(
                    [tb[0], tb[2], tb[0], tb[2]],
                    [tb[1], tb[1], tb[3], tb[3]],
                )
                raw_win = from_bounds(min(b_xs), min(b_ys), max(b_xs), max(b_ys), src.transform)
                col_off = max(0, int(np.floor(raw_win.col_off)) - 2)
                row_off = max(0, int(np.floor(raw_win.row_off)) - 2)
                col_end = min(src.width, int(np.ceil(raw_win.col_off + raw_win.width)) + 2)
                row_end = min(src.height, int(np.ceil(raw_win.row_off + raw_win.height)) + 2)
                win = Window(col_off, row_off, max(1, col_end - col_off), max(1, row_end - row_off))
                raw_arr = src.read(1, window=win)
                win_transform = src.window_transform(win)
                nodata_val = src.nodata if src.nodata is not None else 0

                if raw_arr.dtype.kind == "f":
                    cal = raw_arr.astype(np.float32)
                    cal[~np.isfinite(cal)] = np.nan
                else:
                    cal = raw_arr.astype(np.float32) * scale + offset
                    cal[raw_arr == nodata_val] = np.nan
                    cal[(cal < -0.05) | (cal > 1.5)] = np.nan

                aligned = reproject_array_to_grid(
                    src_array=cal,
                    src_transform=win_transform,
                    src_crs=src.crs,
                    target_grid=target_grid,
                    resampling="bilinear",
                )
                cube_bip[:, :, idx] = aligned
                native_res_meta[band_id] = 30.0

        # Align QA_PIXEL with nearest-neighbor resampling and map bits to SCL-compatible classes:
        # 0=NoData/fill, 3=cloud shadow, 4=clear land, 6=water, 8=cloud/dilated/cirrus, 11=snow/ice.
        with rasterio.open(qa_path) as qa_src:
            raw_qa = qa_src.read(1)
            qa_aligned = reproject_array_to_grid(
                src_array=raw_qa.astype(np.float32),
                src_transform=qa_src.transform,
                src_crs=qa_src.crs,
                target_grid=target_grid,
                resampling="nearest",
            )
        qa_int = np.where(np.isfinite(qa_aligned), qa_aligned, 1.0).astype(np.uint16)
        mapped_cls = np.full(qa_int.shape, 4, dtype=np.uint8)
        mapped_cls[(qa_int & (1 << 0)) != 0] = 0  # Fill
        mapped_cls[(qa_int & (1 << 7)) != 0] = 6  # Water
        mapped_cls[(qa_int & (1 << 5)) != 0] = 11  # Snow
        mapped_cls[(qa_int & (1 << 4)) != 0] = 3  # Cloud shadow
        mapped_cls[(qa_int & ((1 << 1) | (1 << 2) | (1 << 3))) != 0] = 8  # Dilated/Cirrus/Cloud

        valid_mask = (mapped_cls != 0) & np.isfinite(cube_bip).any(axis=2)
        bbox_wgs84 = _bounds_to_wgs84(target_grid.bounds, target_grid.crs)

        meta = NormalizedCubeMetadata(
            scene_id=record.scene_id,
            sensor="landsat",
            product=record.product,
            version=record.version,
            acquired_at=record.acquired_at,
            normalized_at=datetime.now(UTC),
            pipeline_version=self._settings.pipeline_version,
            crs=str(target_grid.crs),
            transform=(
                target_grid.transform.a,
                target_grid.transform.b,
                target_grid.transform.c,
                target_grid.transform.d,
                target_grid.transform.e,
                target_grid.transform.f,
            ),
            width=target_grid.width,
            height=target_grid.height,
            band_count=len(spectral_bands),
            analysis_resolution_m=analysis_res,
            native_resolutions_m=native_res_meta,
            bands=list(spectral_bands),
            wavelengths_nm=[band_centers[b] for b in spectral_bands],
            good_wavelengths=[True] * len(spectral_bands),
            scale_offset_applied={"reflectance": {"scale": scale, "offset": offset}},
            bbox_wgs84=bbox_wgs84,
            partial_coverage=partial_coverage,
            quality_layer="QA_PIXEL",
            reflectance_mmap_path="",
            quality_tif_path="",
            cube_meta_path="",
            reflectance_sha256="",
            quality_sha256="",
            quality_warnings=warnings,
        )
        return self._cube_store.write_cube(
            metadata=meta,
            reflectance_bip=cube_bip,
            quality_class=mapped_cls,
            valid_mask=valid_mask,
        )
