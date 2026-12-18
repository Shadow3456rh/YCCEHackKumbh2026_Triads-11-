"""Georeferenced WebMercator PNG tile server backed by normalized cubes and science outputs."""

from __future__ import annotations

import io
import json
import re
import threading
from collections import OrderedDict
from pathlib import Path

import morecantile
import numpy as np
import rasterio
import rasterio.warp
from affine import Affine
from PIL import Image
from rasterio.crs import CRS
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from shapely.geometry import box

from app.config import Settings
from app.providers.base import ProviderError
from app.registry.store import RegistryStore
from app.schemas.cubes import NormalizedCubeMetadata
from app.schemas.runtime import (
    LegendEntry,
    SceneTileMetadataResponse,
    SuperpixelStatsResponse,
    TileLayerInfo,
    TileLayerType,
)
from app.science.config import load_science_config
from app.science.engine import SpectralScienceEngine
from app.science.indices import aggregate_emit_window
from app.science.masks import ExclusionBit
from app.science.superpixels import compute_superpixel_classification
from app.storage.cube_store import CubeStore

_TMS = morecantile.tms.get("WebMercatorQuad")
_TILE_SIZE = 256
_WEBMERCATOR_CRS = CRS.from_epsg(3857)

# Scientific Atlas exact severity palette
_SEVERITY_RGBA: dict[int, tuple[int, int, int, int]] = {
    0: (155, 168, 183, 190),  # #9BA8B7 unknown/excluded
    1: (46, 125, 50, 200),    # #2E7D32 healthy
    2: (214, 166, 0, 215),    # #D6A600 mild
    3: (221, 117, 30, 225),   # #DD751E moderate
    4: (184, 50, 50, 235),    # #B83232 severe
}

# Operational quality mask palette (strictly neutral/blue-slate, never severity green/red)
_QUALITY_RGBA: dict[int, tuple[int, int, int, int]] = {
    0: (0, 0, 0, 0),          # Outside / NoData -> transparent
    1: (36, 87, 214, 150),    # Eligible land -> #2457D6 accent
    2: (226, 232, 240, 220),  # Cloud / snow -> bright slate
    3: (100, 116, 139, 200),  # Shadow / water -> cool slate
    4: (148, 163, 184, 210),  # Roof / bare soil confounder -> muted slate
}


# Operational cloud/shadow mask overlay (clear sky transparent so it layers cleanly on any map)
_CLOUD_MASK_RGBA: dict[int, tuple[int, int, int, int]] = {
    0: (0, 0, 0, 0),          # Outside / NoData -> transparent
    1: (0, 0, 0, 0),          # Eligible clear land -> transparent
    2: (224, 242, 254, 215),  # Cloud / cirrus / snow -> crisp sky-white veil
    3: (30, 41, 59, 175),     # Cloud shadow / water -> cool slate shadow
    4: (148, 163, 184, 110),  # Bright roof / bare soil -> subtle muted wash
}


def _build_lut(mapping: dict[int, tuple[int, int, int, int]]) -> np.ndarray:
    lut = np.zeros((256, 4), dtype=np.uint8)
    for code, rgba in mapping.items():
        if 0 <= code < 256:
            lut[code] = rgba
    return lut


def _build_ndvi_lut() -> np.ndarray:
    lut = np.zeros((256, 4), dtype=np.uint8)
    idx = np.arange(1, 256, dtype=np.float32)
    t = (idx - 1.0) / 254.0
    lut[1:, 0] = np.round(226.0 - t * 196.0).astype(np.uint8)
    lut[1:, 1] = np.round(232.0 - t * 168.0).astype(np.uint8)
    lut[1:, 2] = np.round(240.0 - t * 65.0).astype(np.uint8)
    lut[1:, 3] = 210
    return lut


_STRESS_LUT = _build_lut(_SEVERITY_RGBA)
_QUALITY_LUT = _build_lut(_QUALITY_RGBA)
_CLOUD_MASK_LUT = _build_lut(_CLOUD_MASK_RGBA)
_NDVI_LUT = _build_ndvi_lut()


def _safe_id(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", value)


def _transparent_png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (_TILE_SIZE, _TILE_SIZE), (0, 0, 0, 0)).save(buf, format="PNG")
    return buf.getvalue()


_TRANSPARENT_PNG_BYTES = _transparent_png()


def _rgba_to_png(rgba: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG", optimize=False)
    return buf.getvalue()


class TileService:
    """Computes and caches 256x256 RGBA PNG map tiles from real normalized scene data."""

    def __init__(
        self,
        settings: Settings,
        registry: RegistryStore,
        cube_store: CubeStore,
        *,
        max_tile_cache: int = 1024,
    ) -> None:
        self._settings = settings
        self._registry = registry
        self._cube_store = cube_store
        self._engine = SpectralScienceEngine()
        self._tile_dir = (settings.data_dir / "tiles").resolve()
        self._max_cache = max(16, max_tile_cache)
        self._lock = threading.RLock()
        self._png_cache: OrderedDict[tuple[str, ...], bytes] = OrderedDict()
        self._derived_cache: OrderedDict[str, tuple[np.ndarray, Affine, CRS]] = OrderedDict()
        self._superpixel_cache: OrderedDict[str, tuple[np.ndarray, Affine, CRS]] = OrderedDict()
        self._rgb_cache: OrderedDict[
            str, tuple[np.ndarray, np.ndarray, Affine, CRS]
        ] = OrderedDict()

    def _load_meta(self, scene_id: str) -> NormalizedCubeMetadata:
        record = self._registry.get_scene(scene_id)
        if record is None:
            raise ProviderError(
                f"Scene '{scene_id}' not found in registry.",
                error_code="SCENE_NOT_FOUND",
                retryable=False,
            )
        meta = self._cube_store.load_metadata(
            record.sensor,
            record.scene_id,
            self._settings.pipeline_version,
        )
        if meta is None:
            raise ProviderError(
                f"Scene '{scene_id}' is not normalized yet.",
                error_code="SCENE_NOT_PREPARED",
                retryable=False,
            )
        return meta

    def get_metadata(self, scene_id: str) -> SceneTileMetadataResponse:
        meta = self._load_meta(scene_id)
        cfg_ver = self._engine.config_version
        base = f"/api/v1/tiles/{scene_id}"
        layers = [
            TileLayerInfo(
                layer="rgb",
                label="True Color RGB",
                tile_url_template=f"{base}/rgb/{{z}}/{{x}}/{{y}}.png",
                legend=[
                    LegendEntry(
                        label="Calibrated RGB",
                        color_hex="#526174",
                        description="Linear stretch [0.02, 0.30] on B04/B03/B02 (or EMIT visible).",
                    )
                ],
            ),
            TileLayerInfo(
                layer="stress",
                label="Agricultural Stress",
                tile_url_template=f"{base}/stress/{{z}}/{{x}}/{{y}}.png",
                legend=[
                    LegendEntry(
                        label="Healthy",
                        color_hex="#2E7D32",
                        description="Score < 0.25 on eligible cropland",
                    ),
                    LegendEntry(
                        label="Mild",
                        color_hex="#D6A600",
                        description="Score 0.25–0.45",
                    ),
                    LegendEntry(
                        label="Moderate",
                        color_hex="#DD751E",
                        description="Score 0.45–0.70",
                    ),
                    LegendEntry(
                        label="Severe",
                        color_hex="#B83232",
                        description="Score >= 0.70",
                    ),
                    LegendEntry(
                        label="Unknown / Excluded",
                        color_hex="#9BA8B7",
                        description="Cloud, shadow, water, bright roof, or bare soil",
                    ),
                ],
            ),
            TileLayerInfo(
                layer="quality",
                label="Quality & Confounder Mask",
                tile_url_template=f"{base}/quality/{{z}}/{{x}}/{{y}}.png",
                legend=[
                    LegendEntry(
                        label="Eligible Land",
                        color_hex="#2457D6",
                        description="Usable land surface passing quality/confounder checks",
                    ),
                    LegendEntry(
                        label="Cloud / Snow",
                        color_hex="#E2E8F0",
                        description="SCL cloud/cirrus/snow masked",
                    ),
                    LegendEntry(
                        label="Shadow / Water",
                        color_hex="#64748B",
                        description="Cast/cloud shadow or water body excluded",
                    ),
                    LegendEntry(
                        label="Roof / Bare Soil",
                        color_hex="#94A3B8",
                        description="Bright impervious roof or bare-soil confounder rejected",
                    ),
                ],
            ),
            TileLayerInfo(
                layer="ndvi",
                label="NDVI",
                tile_url_template=f"{base}/ndvi/{{z}}/{{x}}/{{y}}.png",
                legend=[
                    LegendEntry(
                        label="Low NDVI (<= 0.1)",
                        color_hex="#E2E8F0",
                        description="Low green biomass / bare surface",
                    ),
                    LegendEntry(
                        label="Moderate NDVI (~0.4)",
                        color_hex="#60A5FA",
                        description="Moderate canopy cover",
                    ),
                    LegendEntry(
                        label="High NDVI (>= 0.8)",
                        color_hex="#1E40AF",
                        description="Dense green vegetation",
                    ),
                ],
            ),
            TileLayerInfo(
                layer="cloud_mask",
                label="Cloud & Shadow Mask Overlay",
                tile_url_template=f"{base}/cloud_mask/{{z}}/{{x}}/{{y}}.png",
                legend=[
                    LegendEntry(
                        label="Cloud / Cirrus",
                        color_hex="#E0F2FE",
                        description="Masked cloud or high-cirrus pixels excluded from scoring",
                    ),
                    LegendEntry(
                        label="Shadow / Water",
                        color_hex="#1E293B",
                        description="Cloud shadow or water surface excluded from scoring",
                    ),
                    LegendEntry(
                        label="Soil / Roof",
                        color_hex="#94A3B8",
                        description="Bare soil or bright impervious roof excluded from scoring",
                    ),
                ],
            ),
        ]
        return SceneTileMetadataResponse(
            scene_id=meta.scene_id,
            sensor=meta.sensor,
            acquired_at=meta.acquired_at,
            crs=meta.crs,
            bbox_wgs84=meta.bbox_wgs84,
            min_zoom=6,
            max_zoom=16,
            tile_size=_TILE_SIZE,
            pipeline_version=meta.pipeline_version,
            config_version=cfg_ver,
            layers=layers,
        )

    def _ensure_derived_raster(self, meta: NormalizedCubeMetadata) -> Path:
        """Compute and cache 3-band derived science raster (stress, quality_group, ndvi_u8)."""
        cfg_ver = self._engine.config_version
        out_path = (
            self._tile_dir
            / meta.sensor
            / _safe_id(meta.scene_id)
            / _safe_id(meta.pipeline_version)
            / f"derived_{_safe_id(cfg_ver)}.tif"
        ).resolve()
        if out_path.is_file():
            return out_path

        out_path.parent.mkdir(parents=True, exist_ok=True)
        handle = self._cube_store.open_handle(meta)
        win = self._engine.analyze_window(
            handle,
            0,
            0,
            meta.height,
            meta.width,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )

        # Band 1: stress category (0=unknown/excluded, 1..4=healthy..severe, 255=outside valid)
        stress_band = win.severity.category_code.astype(np.uint8, copy=True)

        # Band 2: operational quality (0=NoData, 1=eligible, 2=cloud/snow, 3=shadow/water, 4=conf)
        bm = win.masks.bitmask
        q_band = np.zeros((meta.height, meta.width), dtype=np.uint8)
        q_band[win.masks.eligible_mask] = 1
        q_band[(bm & (int(ExclusionBit.CLOUD) | int(ExclusionBit.SNOW_ICE))) > 0] = 2
        q_band[(bm & (int(ExclusionBit.SHADOW) | int(ExclusionBit.WATER))) > 0] = 3
        q_band[(bm & (int(ExclusionBit.BRIGHT_ROOF) | int(ExclusionBit.BARE_SOIL))) > 0] = 4
        q_band[(bm & int(ExclusionBit.NODATA)) > 0] = 0

        # Band 3: NDVI scaled [0..1] -> [1..255], 0 = NaN
        ndvi = win.indices.ndvi
        ndvi_u8 = np.zeros((meta.height, meta.width), dtype=np.uint8)
        fin = np.isfinite(ndvi)
        if fin.any():
            clipped = np.clip(ndvi[fin], 0.0, 1.0)
            ndvi_u8[fin] = np.clip(np.round(clipped * 254.0) + 1.0, 1, 255).astype(np.uint8)

        tmp_path = out_path.with_suffix(".tif.tmp")
        with rasterio.open(
            tmp_path,
            "w",
            driver="GTiff",
            height=meta.height,
            width=meta.width,
            count=3,
            dtype="uint8",
            crs=meta.crs,
            transform=Affine(*meta.transform),
            compress="deflate",
        ) as dst:
            dst.write(stress_band, 1)
            dst.write(q_band, 2)
            dst.write(ndvi_u8, 3)
        tmp_path.replace(out_path)
        return out_path

    def _superpixel_paths(self, meta: NormalizedCubeMetadata) -> tuple[Path, Path]:
        cfg_ver = _safe_id(self._engine.config_version)
        base_dir = (
            self._tile_dir
            / meta.sensor
            / _safe_id(meta.scene_id)
            / _safe_id(meta.pipeline_version)
        ).resolve()
        return base_dir / f"superpixel_{cfg_ver}.tif", base_dir / f"superpixel_{cfg_ver}.json"

    def _ensure_superpixel_raster(self, meta: NormalizedCubeMetadata) -> tuple[Path, dict]:
        """Compute and cache SLIC superpixel-classified 3-band raster (leaves original intact)."""
        out_path, stats_path = self._superpixel_paths(meta)
        if out_path.is_file() and stats_path.is_file():
            try:
                stats = json.loads(stats_path.read_text(encoding="utf-8"))
                return out_path, stats
            except Exception:
                pass

        out_path.parent.mkdir(parents=True, exist_ok=True)
        handle = self._cube_store.open_handle(meta)
        win = self._engine.analyze_window(
            handle,
            0,
            0,
            meta.height,
            meta.width,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )
        sp_res = compute_superpixel_classification(win)

        # Preserve crisp original pixel-level quality/cloud mask untouched
        bm = win.masks.bitmask
        q_band = np.zeros((meta.height, meta.width), dtype=np.uint8)
        q_band[win.masks.eligible_mask] = 1
        q_band[(bm & (int(ExclusionBit.CLOUD) | int(ExclusionBit.SNOW_ICE))) > 0] = 2
        q_band[(bm & (int(ExclusionBit.SHADOW) | int(ExclusionBit.WATER))) > 0] = 3
        q_band[(bm & (int(ExclusionBit.BRIGHT_ROOF) | int(ExclusionBit.BARE_SOIL))) > 0] = 4
        q_band[(bm & int(ExclusionBit.NODATA)) > 0] = 0

        tmp_path = out_path.with_suffix(".tif.tmp")
        with rasterio.open(
            tmp_path,
            "w",
            driver="GTiff",
            height=meta.height,
            width=meta.width,
            count=3,
            dtype="uint8",
            crs=meta.crs,
            transform=Affine(*meta.transform),
            compress="deflate",
        ) as dst:
            dst.write(sp_res.stress_category_sp, 1)
            dst.write(q_band, 2)
            dst.write(sp_res.ndvi_u8_sp, 3)
        tmp_path.replace(out_path)

        stats = {
            "scene_id": meta.scene_id,
            "algorithm": "SLIC Multi-Spectral Superpixel",
            "step_px": sp_res.step_px,
            "compactness": sp_res.compactness,
            "superpixel_count": sp_res.superpixel_count,
            "eligible_pixels": sp_res.eligible_pixels,
            "mean_pixels_per_superpixel": sp_res.mean_pixels_per_superpixel,
            "reduction_ratio": sp_res.reduction_ratio,
            "timing_ms": sp_res.timing_ms,
        }
        tmp_stats = stats_path.with_suffix(".json.tmp")
        tmp_stats.write_text(json.dumps(stats), encoding="utf-8")
        tmp_stats.replace(stats_path)
        return out_path, stats

    def get_superpixel_stats(self, scene_id: str) -> SuperpixelStatsResponse:
        meta = self._load_meta(scene_id)
        _, stats = self._ensure_superpixel_raster(meta)
        return SuperpixelStatsResponse(**stats)

    def _get_superpixel_source(
        self, meta: NormalizedCubeMetadata
    ) -> tuple[np.ndarray, Affine, CRS]:
        cache_key = f"{meta.scene_id}:{meta.pipeline_version}:{self._engine.config_version}:sp"
        with self._lock:
            cached = self._superpixel_cache.get(cache_key)
            if cached is not None:
                self._superpixel_cache.move_to_end(cache_key)
                return cached

        sp_tif, _ = self._ensure_superpixel_raster(meta)
        with rasterio.open(sp_tif) as src:
            arr_3hw = src.read()
            entry = (arr_3hw, src.transform, src.crs)

        with self._lock:
            self._superpixel_cache[cache_key] = entry
            while len(self._superpixel_cache) > 8:
                self._superpixel_cache.popitem(last=False)
        return entry

    def render_tile(
        self,
        scene_id: str,
        layer: TileLayerType,
        z: int,
        x: int,
        y: int,
        *,
        superpixel: bool = False,
    ) -> bytes:
        meta = self._load_meta(scene_id)
        use_sp = bool(superpixel and layer in ("stress", "ndvi"))
        cache_key = (
            meta.scene_id,
            meta.pipeline_version,
            self._engine.config_version,
            layer,
            "sp" if use_sp else "px",
            str(z),
            str(x),
            str(y),
        )
        with self._lock:
            if cache_key in self._png_cache:
                self._png_cache.move_to_end(cache_key)
                return self._png_cache[cache_key]

        tile_bounds_ll = _TMS.bounds(x, y, z)
        tile_box = box(
            tile_bounds_ll.left,
            tile_bounds_ll.bottom,
            tile_bounds_ll.right,
            tile_bounds_ll.top,
        )
        scene_box = box(*meta.bbox_wgs84)
        if not tile_box.intersects(scene_box):
            return _TRANSPARENT_PNG_BYTES

        xy_bounds = _TMS.xy_bounds(x, y, z)
        dst_transform = from_bounds(
            xy_bounds.left,
            xy_bounds.bottom,
            xy_bounds.right,
            xy_bounds.top,
            _TILE_SIZE,
            _TILE_SIZE,
        )

        if layer == "rgb":
            png_bytes = self._render_rgb_tile(meta, dst_transform)
        else:
            png_bytes = self._render_derived_tile(meta, layer, dst_transform, superpixel=use_sp)

        with self._lock:
            self._png_cache[cache_key] = png_bytes
            while len(self._png_cache) > self._max_cache:
                self._png_cache.popitem(last=False)

        return png_bytes

    def _get_rgb_source(
        self, meta: NormalizedCubeMetadata
    ) -> tuple[np.ndarray, np.ndarray, Affine, CRS]:
        cache_key = f"{meta.scene_id}:{meta.pipeline_version}"
        with self._lock:
            cached = self._rgb_cache.get(cache_key)
            if cached is not None:
                self._rgb_cache.move_to_end(cache_key)
                return cached

        handle = self._cube_store.open_handle(meta)
        rfl_win, q_win = handle.read_window(0, 0, meta.height, meta.width)
        valid_src = (
            q_win[1].astype(bool)
            if q_win.shape[0] > 1
            else np.isfinite(rfl_win).any(axis=2)
        )

        if meta.sensor == "sentinel2":
            idx = {b: i for i, b in enumerate(meta.bands)}
            red = rfl_win[:, :, idx["B04"]]
            green = rfl_win[:, :, idx["B03"]]
            blue = rfl_win[:, :, idx["B02"]]
        elif meta.sensor == "landsat":
            idx = {b: i for i, b in enumerate(meta.bands)}
            red = rfl_win[:, :, idx["B4"]]
            green = rfl_win[:, :, idx["B3"]]
            blue = rfl_win[:, :, idx["B2"]]
        else:
            win_cfg = load_science_config()["emit_bandpass_windows_nm"]
            good_mask = np.asarray(meta.good_wavelengths, dtype=bool)
            red, _ = aggregate_emit_window(
                rfl_win, meta.wavelengths_nm, good_mask, tuple(win_cfg["red"]["range_nm"])
            )
            green, _ = aggregate_emit_window(
                rfl_win, meta.wavelengths_nm, good_mask, tuple(win_cfg["green"]["range_nm"])
            )
            blue, _ = aggregate_emit_window(
                rfl_win, meta.wavelengths_nm, good_mask, tuple(win_cfg["blue"]["range_nm"])
            )

        rgb_src = np.empty((3, meta.height, meta.width), dtype=np.uint8)
        for ch_idx, band_arr in enumerate((red, green, blue)):
            scaled = np.clip((np.nan_to_num(band_arr, nan=0.0) - 0.02) / 0.28, 0.0, 1.0)
            rgb_src[ch_idx] = np.round(scaled * 255.0).astype(np.uint8)

        alpha_src = np.where(valid_src & np.isfinite(red), 255, 0).astype(np.uint8)
        src_crs = CRS.from_user_input(meta.crs)
        src_tr = Affine(*meta.transform)
        entry = (rgb_src, alpha_src, src_tr, src_crs)

        with self._lock:
            self._rgb_cache[cache_key] = entry
            while len(self._rgb_cache) > 4:
                self._rgb_cache.popitem(last=False)
        return entry

    def _get_derived_source(
        self, meta: NormalizedCubeMetadata
    ) -> tuple[np.ndarray, Affine, CRS]:
        cache_key = f"{meta.scene_id}:{meta.pipeline_version}:{self._engine.config_version}"
        with self._lock:
            cached = self._derived_cache.get(cache_key)
            if cached is not None:
                self._derived_cache.move_to_end(cache_key)
                return cached

        derived_tif = self._ensure_derived_raster(meta)
        with rasterio.open(derived_tif) as src:
            arr_3hw = src.read()
            entry = (arr_3hw, src.transform, src.crs)

        with self._lock:
            self._derived_cache[cache_key] = entry
            while len(self._derived_cache) > 8:
                self._derived_cache.popitem(last=False)
        return entry

    def _render_rgb_tile(self, meta: NormalizedCubeMetadata, dst_transform: Affine) -> bytes:
        rgb_src, alpha_src, src_tr, src_crs = self._get_rgb_source(meta)

        alpha_dst = np.zeros((_TILE_SIZE, _TILE_SIZE), dtype=np.uint8)
        rasterio.warp.reproject(
            source=alpha_src,
            destination=alpha_dst,
            src_transform=src_tr,
            src_crs=src_crs,
            src_nodata=0,
            dst_transform=dst_transform,
            dst_crs=_WEBMERCATOR_CRS,
            dst_nodata=0,
            resampling=Resampling.nearest,
        )
        if not (alpha_dst > 0).any():
            return _TRANSPARENT_PNG_BYTES

        rgb_dst = np.zeros((3, _TILE_SIZE, _TILE_SIZE), dtype=np.uint8)
        rasterio.warp.reproject(
            source=rgb_src,
            destination=rgb_dst,
            src_transform=src_tr,
            src_crs=src_crs,
            dst_transform=dst_transform,
            dst_crs=_WEBMERCATOR_CRS,
            resampling=Resampling.bilinear,
        )

        rgba = np.empty((_TILE_SIZE, _TILE_SIZE, 4), dtype=np.uint8)
        rgba[:, :, :3] = np.transpose(rgb_dst, (1, 2, 0))
        rgba[:, :, 3] = alpha_dst
        return _rgba_to_png(rgba)

    def _render_derived_tile(
        self,
        meta: NormalizedCubeMetadata,
        layer: TileLayerType,
        dst_transform: Affine,
        *,
        superpixel: bool = False,
    ) -> bytes:
        arr_3hw, src_tr, src_crs = (
            self._get_superpixel_source(meta)
            if superpixel
            else self._get_derived_source(meta)
        )
        band_idx = {"stress": 0, "quality": 1, "cloud_mask": 1, "ndvi": 2}[layer]
        sentinel_nodata = 255 if layer == "stress" else 0

        dst_arr = np.full((_TILE_SIZE, _TILE_SIZE), sentinel_nodata, dtype=np.uint8)
        rasterio.warp.reproject(
            source=arr_3hw[band_idx],
            destination=dst_arr,
            src_transform=src_tr,
            src_crs=src_crs,
            src_nodata=sentinel_nodata,
            dst_transform=dst_transform,
            dst_crs=_WEBMERCATOR_CRS,
            dst_nodata=sentinel_nodata,
            resampling=Resampling.nearest,
        )

        if np.all(dst_arr == sentinel_nodata):
            return _TRANSPARENT_PNG_BYTES

        lut = (
            _STRESS_LUT
            if layer == "stress"
            else _QUALITY_LUT
            if layer == "quality"
            else _CLOUD_MASK_LUT
            if layer == "cloud_mask"
            else _NDVI_LUT
        )
        rgba = lut[dst_arr]
        return _rgba_to_png(rgba)
