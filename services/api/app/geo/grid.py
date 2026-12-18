"""Grid alignment, resampling rules, and pixel-center WGS84 coordinate conversions."""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pyproj
import rasterio.warp
from affine import Affine
from rasterio.crs import CRS
from rasterio.enums import Resampling
from rasterio.transform import from_origin

from app.providers.base import ProviderError


@dataclass(frozen=True)
class TargetGrid:
    """Canonical projected spatial grid specification."""

    crs: CRS
    transform: Affine
    width: int
    height: int
    bounds: tuple[float, float, float, float]
    resolution_m: float


@dataclass(frozen=True)
class PixelCoordResult:
    """Result of mapping WGS84 lon/lat to native pixel row/col."""

    covered: bool
    row: int | None
    col: int | None
    x_proj: float
    y_proj: float
    reason: str | None = None


def lonlat_to_rowcol(
    lon: float,
    lat: float,
    *,
    crs: CRS | str,
    transform: Affine,
    width: int,
    height: int,
    transformer: pyproj.Transformer | None = None,
    inv_transform: Affine | None = None,
) -> PixelCoordResult:
    """Convert WGS84 lon/lat to 0-based (row, col) using explicit pixel-center convention."""
    if not (math.isfinite(lon) and math.isfinite(lat)):
        return PixelCoordResult(
            covered=False,
            row=None,
            col=None,
            x_proj=float("nan"),
            y_proj=float("nan"),
            reason="NON_FINITE_COORDINATES",
        )
    if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
        return PixelCoordResult(
            covered=False,
            row=None,
            col=None,
            x_proj=float("nan"),
            y_proj=float("nan"),
            reason="OUT_OF_WGS84_BOUNDS",
        )

    if transformer is None:
        crs_obj = CRS.from_user_input(crs)
        transformer = pyproj.Transformer.from_crs("EPSG:4326", crs_obj, always_xy=True)
    x_proj, y_proj = transformer.transform(lon, lat)
    if not (math.isfinite(x_proj) and math.isfinite(y_proj)):
        return PixelCoordResult(
            covered=False,
            row=None,
            col=None,
            x_proj=float("nan"),
            y_proj=float("nan"),
            reason="PROJECTION_FAILED",
        )

    inv_tr = inv_transform if inv_transform is not None else ~transform
    col_f, row_f = inv_tr @ (x_proj, y_proj)
    col = int(math.floor(col_f))
    row = int(math.floor(row_f))

    if row < 0 or row >= height or col < 0 or col >= width:
        return PixelCoordResult(
            covered=False,
            row=None,
            col=None,
            x_proj=float(x_proj),
            y_proj=float(y_proj),
            reason="OUTSIDE_SCENE_EXTENT",
        )

    return PixelCoordResult(
        covered=True,
        row=row,
        col=col,
        x_proj=float(x_proj),
        y_proj=float(y_proj),
        reason=None,
    )


def rowcol_to_lonlat(
    row: int,
    col: int,
    *,
    crs: CRS | str,
    transform: Affine,
) -> tuple[float, float]:
    """Convert 0-based (row, col) pixel center to WGS84 (lon, lat)."""
    x_proj, y_proj = transform @ (col + 0.5, row + 0.5)
    crs_obj = CRS.from_user_input(crs)
    transformer = pyproj.Transformer.from_crs(crs_obj, "EPSG:4326", always_xy=True)
    lon, lat = transformer.transform(x_proj, y_proj)
    return float(lon), float(lat)


def build_target_grid(
    *,
    bounds: tuple[float, float, float, float],
    crs: CRS | str,
    resolution_m: float,
) -> TargetGrid:
    """Create a snapped projected TargetGrid at the given metric resolution."""
    if resolution_m <= 0.0:
        raise ValueError("resolution_m must be positive.")
    crs_obj = CRS.from_user_input(crs)
    left, bottom, right, top = bounds
    snapped_left = math.floor(left / resolution_m) * resolution_m
    snapped_top = math.ceil(top / resolution_m) * resolution_m
    width = max(1, int(math.ceil((right - snapped_left) / resolution_m)))
    height = max(1, int(math.ceil((snapped_top - bottom) / resolution_m)))
    snapped_right = snapped_left + width * resolution_m
    snapped_bottom = snapped_top - height * resolution_m
    transform = from_origin(snapped_left, snapped_top, resolution_m, resolution_m)
    return TargetGrid(
        crs=crs_obj,
        transform=transform,
        width=width,
        height=height,
        bounds=(snapped_left, snapped_bottom, snapped_right, snapped_top),
        resolution_m=float(resolution_m),
    )


def reproject_array_to_grid(
    source: np.ndarray,
    *,
    src_crs: CRS | str,
    src_transform: Affine,
    dst_grid: TargetGrid,
    categorical: bool = False,
    src_nodata: float | int | None = None,
    dst_nodata: float | int | None = None,
) -> np.ndarray:
    """Reproject a 2D array to dst_grid, enforcing nearest resampling for categorical layers."""
    src_crs_obj = CRS.from_user_input(src_crs)
    if categorical:
        out_dtype = np.uint8 if source.dtype == np.uint8 else source.dtype
        dst = np.full((dst_grid.height, dst_grid.width), dst_nodata or 0, dtype=out_dtype)
        resampling = Resampling.nearest
    else:
        dst = np.full(
            (dst_grid.height, dst_grid.width),
            np.nan if dst_nodata is None else dst_nodata,
            dtype=np.float32,
        )
        resampling = Resampling.bilinear
        src_nodata = np.nan if src_nodata is None else src_nodata
        dst_nodata = np.nan if dst_nodata is None else dst_nodata

    rasterio.warp.reproject(
        source=source,
        destination=dst,
        src_transform=src_transform,
        src_crs=src_crs_obj,
        src_nodata=src_nodata,
        dst_transform=dst_grid.transform,
        dst_crs=dst_grid.crs,
        dst_nodata=dst_nodata,
        resampling=resampling,
    )
    return dst


def align_same_sensor_grids(grids: list[TargetGrid]) -> TargetGrid:
    """Compute a common aligned grid across overlapping same-sensor observations."""
    if not grids:
        raise ValueError("At least one grid is required for alignment.")
    ref_crs = grids[0].crs
    for g in grids[1:]:
        if g.crs != ref_crs:
            raise ProviderError(
                f"Cannot align grids with mismatched CRS ({g.crs} vs {ref_crs}).",
                error_code="CRS_MISMATCH",
                retryable=False,
            )

    left = max(g.bounds[0] for g in grids)
    bottom = max(g.bounds[1] for g in grids)
    right = min(g.bounds[2] for g in grids)
    top = min(g.bounds[3] for g in grids)
    if left >= right or bottom >= top:
        raise ProviderError(
            "Same-sensor observations have zero spatial intersection.",
            error_code="NO_SPATIAL_OVERLAP",
            retryable=False,
        )

    resolution = max(g.resolution_m for g in grids)
    return build_target_grid(
        bounds=(left, bottom, right, top),
        crs=ref_crs,
        resolution_m=resolution,
    )
