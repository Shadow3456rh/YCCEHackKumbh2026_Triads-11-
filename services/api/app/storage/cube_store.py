"""Bounded storage layout, memory-mapped BIP cube reads, and handle cache."""

from __future__ import annotations

import hashlib
import json
import re
import threading
from collections import OrderedDict
from pathlib import Path

import numpy as np
import pyproj
import rasterio
from affine import Affine
from rasterio.crs import CRS

from app.geo.calibration import get_sentinel2_scl_classes
from app.geo.grid import lonlat_to_rowcol
from app.providers.base import ProviderError
from app.schemas.cubes import (
    NormalizedCubeMetadata,
    RawPixelSpectrumResult,
    RawSpectrumSample,
)


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _safe_id(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", value)


class NormalizedCubeHandle:
    """Bounded read-only handle to a memory-mapped normalized BIP cube and quality GeoTIFF."""

    def __init__(self, metadata: NormalizedCubeMetadata) -> None:
        self.metadata = metadata
        self._crs = CRS.from_user_input(metadata.crs)
        self._transform = Affine(*metadata.transform)
        self._inv_transform = ~self._transform
        self._to_crs = pyproj.Transformer.from_crs("EPSG:4326", self._crs, always_xy=True)
        self._scl_labels = get_sentinel2_scl_classes()
        self._mmap: np.memmap | None = np.memmap(
            metadata.reflectance_mmap_path,
            dtype="float32",
            mode="r",
            shape=(metadata.height, metadata.width, metadata.band_count),
        )
        self._quality_ds: rasterio.DatasetReader | None = rasterio.open(metadata.quality_tif_path)
        self._quality_cache: np.ndarray | None = None
        if metadata.width * metadata.height <= 4_000_000:
            # Small quality GeoTIFF (~<= 8 MB): keep decoded uint8 array in RAM for O(1) clicks.
            self._quality_cache = self._quality_ds.read()

    def close(self) -> None:
        self._quality_cache = None
        if self._mmap is not None:
            inner = getattr(self._mmap, "_mmap", None)
            self._mmap = None
            if inner is not None:
                inner.close()
        if self._quality_ds is not None:
            self._quality_ds.close()
            self._quality_ds = None

    def read_raw_spectrum(self, lon: float, lat: float) -> RawPixelSpectrumResult:
        """Read calibrated physical reflectance at WGS84 (lon, lat) before analysis masking."""
        if self._mmap is None or self._quality_ds is None:
            raise RuntimeError("NormalizedCubeHandle is closed.")

        coord = lonlat_to_rowcol(
            lon,
            lat,
            crs=self._crs,
            transform=self._transform,
            width=self.metadata.width,
            height=self.metadata.height,
            transformer=self._to_crs,
            inv_transform=self._inv_transform,
        )
        if not coord.covered or coord.row is None or coord.col is None:
            return RawPixelSpectrumResult(
                scene_id=self.metadata.scene_id,
                sensor=self.metadata.sensor,
                acquired_at=self.metadata.acquired_at,
                lon=lon,
                lat=lat,
                covered=False,
                crs=self.metadata.crs,
                analysis_resolution_m=self.metadata.analysis_resolution_m,
                reason=coord.reason or "OUTSIDE_SCENE_EXTENT",
            )

        row, col = coord.row, coord.col
        spectrum = np.asarray(self._mmap[row, col, :], dtype=np.float32)

        if self._quality_cache is not None:
            q_class = int(self._quality_cache[0, row, col])
            valid_flag = (
                bool(self._quality_cache[1, row, col] == 1)
                if self._quality_cache.shape[0] > 1
                else bool(np.isfinite(spectrum).any())
            )
        else:
            q_win = rasterio.windows.Window(col, row, 1, 1)
            q_arr = self._quality_ds.read(window=q_win)
            q_class = int(q_arr[0, 0, 0])
            valid_flag = (
                bool(q_arr[1, 0, 0] == 1)
                if q_arr.shape[0] > 1
                else bool(np.isfinite(spectrum).any())
            )

        if self.metadata.quality_layer == "SCL":
            q_label = self._scl_labels.get(q_class, f"SCL {q_class}")
        else:
            q_label = "Valid GLT Swath" if q_class == 1 else "Invalid / NoData GLT"

        samples: list[RawSpectrumSample] = []
        for idx, band_id in enumerate(self.metadata.bands):
            val = float(spectrum[idx])
            refl = val if np.isfinite(val) else None
            samples.append(
                RawSpectrumSample(
                    band_id=band_id,
                    wavelength_nm=float(self.metadata.wavelengths_nm[idx]),
                    reflectance=refl,
                    good_wavelength=bool(self.metadata.good_wavelengths[idx]),
                )
            )

        return RawPixelSpectrumResult(
            scene_id=self.metadata.scene_id,
            sensor=self.metadata.sensor,
            acquired_at=self.metadata.acquired_at,
            lon=lon,
            lat=lat,
            covered=True,
            row=row,
            col=col,
            crs=self.metadata.crs,
            analysis_resolution_m=self.metadata.analysis_resolution_m,
            quality_class=q_class,
            quality_label=q_label,
            valid_data=valid_flag,
            samples=samples,
            reason=None if valid_flag else "NODATA_PIXEL",
        )

    def read_window(
        self,
        row_off: int,
        col_off: int,
        height: int,
        width: int,
        *,
        max_memory_budget_mb: int = 512,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Read a bounded spatial window (reflectance_bip, quality_bands)."""
        if self._mmap is None or self._quality_ds is None:
            raise RuntimeError("NormalizedCubeHandle is closed.")
        r0 = max(0, row_off)
        c0 = max(0, col_off)
        r1 = min(self.metadata.height, row_off + height)
        c1 = min(self.metadata.width, col_off + width)
        if r1 <= r0 or c1 <= c0:
            raise ProviderError(
                "Requested window falls outside normalized cube bounds.",
                error_code="WINDOW_OUT_OF_BOUNDS",
                retryable=False,
            )
        est_bytes = (r1 - r0) * (c1 - c0) * self.metadata.band_count * 4
        if est_bytes > max_memory_budget_mb * 1024 * 1024:
            raise ProviderError(
                f"Window read exceeds memory budget ({max_memory_budget_mb} MB).",
                error_code="MEMORY_BUDGET_EXCEEDED",
                retryable=False,
            )

        rfl_win = np.array(self._mmap[r0:r1, c0:c1, :], dtype=np.float32, copy=True)
        if self._quality_cache is not None:
            q_win = self._quality_cache[:, r0:r1, c0:c1].copy()
        else:
            q_win = self._quality_ds.read(window=rasterio.windows.Window(c0, r0, c1 - c0, r1 - r0))
        return rfl_win, q_win


class CubeStore:
    """Manages normalized local cube persistence and bounded LRU read handles."""

    def __init__(self, data_dir: Path, *, max_open_handles: int = 4) -> None:
        self._base_dir = (data_dir / "normalized").resolve()
        self._max_open = max(1, max_open_handles)
        self._lock = threading.RLock()
        self._handles: OrderedDict[str, NormalizedCubeHandle] = OrderedDict()

    def cube_dir(self, sensor: str, scene_id: str, pipeline_version: str) -> Path:
        return self._base_dir / sensor / _safe_id(scene_id) / _safe_id(pipeline_version)

    def load_metadata(
        self,
        sensor: str,
        scene_id: str,
        pipeline_version: str,
    ) -> NormalizedCubeMetadata | None:
        meta_path = self.cube_dir(sensor, scene_id, pipeline_version) / "cube_meta.json"
        if not meta_path.is_file():
            return None
        return NormalizedCubeMetadata.model_validate_json(meta_path.read_text(encoding="utf-8"))

    def write_cube(
        self,
        *,
        metadata: NormalizedCubeMetadata,
        reflectance_bip: np.ndarray,
        quality_class: np.ndarray,
        valid_mask: np.ndarray,
    ) -> NormalizedCubeMetadata:
        """Persist calibrated BIP float32 memmap + quality GeoTIFF + cube_meta.json."""
        target_dir = self.cube_dir(metadata.sensor, metadata.scene_id, metadata.pipeline_version)
        target_dir.mkdir(parents=True, exist_ok=True)
        self._evict(metadata.scene_id)

        mmap_path = (target_dir / "reflectance_bip.mmap").resolve()
        quality_path = (target_dir / "quality_mask.tif").resolve()
        meta_path = (target_dir / "cube_meta.json").resolve()

        height, width, band_count = reflectance_bip.shape
        mm = np.memmap(mmap_path, dtype="float32", mode="w+", shape=(height, width, band_count))
        mm[:] = reflectance_bip.astype(np.float32, copy=False)
        mm.flush()
        inner = getattr(mm, "_mmap", None)
        del mm
        if inner is not None:
            inner.close()

        transform = Affine(*metadata.transform)
        with rasterio.open(
            quality_path,
            "w",
            driver="GTiff",
            height=height,
            width=width,
            count=2,
            dtype="uint8",
            crs=metadata.crs,
            transform=transform,
            compress="deflate",
        ) as dst:
            dst.write(quality_class.astype(np.uint8, copy=False), 1)
            dst.write(valid_mask.astype(np.uint8, copy=False), 2)

        final_meta = metadata.model_copy(
            update={
                "reflectance_mmap_path": str(mmap_path),
                "quality_tif_path": str(quality_path),
                "cube_meta_path": str(meta_path),
                "reflectance_sha256": _sha256_file(mmap_path),
                "quality_sha256": _sha256_file(quality_path),
            }
        )
        meta_path.write_text(
            json.dumps(final_meta.model_dump(mode="json"), indent=2),
            encoding="utf-8",
        )
        return final_meta

    def open_handle(self, metadata: NormalizedCubeMetadata) -> NormalizedCubeHandle:
        with self._lock:
            key = f"{metadata.scene_id}:{metadata.pipeline_version}"
            if key in self._handles:
                self._handles.move_to_end(key)
                return self._handles[key]

            handle = NormalizedCubeHandle(metadata)
            self._handles[key] = handle
            while len(self._handles) > self._max_open:
                _, oldest = self._handles.popitem(last=False)
                oldest.close()
            return handle

    def _evict(self, scene_id: str) -> None:
        with self._lock:
            keys = [k for k in self._handles if k.startswith(f"{scene_id}:")]
            for k in keys:
                h = self._handles.pop(k)
                h.close()

    def close_all(self) -> None:
        with self._lock:
            for handle in self._handles.values():
                handle.close()
            self._handles.clear()
