"""NASA EMIT L2A GLT orthorectification, wavelength extraction, and bounded loading."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import rioxarray  # noqa: F401
import xarray as xr
from affine import Affine
from rasterio.crs import CRS

from app.providers.base import ProviderError
from app.schemas.scenes import AOIInput


@dataclass
class EmitOrthorectifiedResult:
    """Orthorectified NASA EMIT reflectance cube and preserved metadata."""

    reflectance_bip: np.ndarray  # (height, width, n_bands), float32, NaN=NoData
    valid_mask: np.ndarray  # (height, width), uint8 (1=valid measured spectrum, 0=invalid/fill)
    wavelengths_nm: list[float]
    good_wavelengths: list[bool]
    crs: CRS
    transform: Affine
    already_orthorectified: bool
    mask_data: np.ndarray | None
    mask_band_names: list[str]
    quality_warnings: list[str]


def _open_nc(path: Path, group: str | None = None) -> xr.Dataset:
    last_exc: Exception | None = None
    for engine in ("h5netcdf", "netcdf4"):
        try:
            return xr.open_dataset(path, engine=engine, group=group)
        except Exception as exc:
            last_exc = exc
    raise ProviderError(
        f"Failed to read EMIT NetCDF '{path.name}': {last_exc}",
        error_code="CORRUPT_NETCDF_FILE",
        retryable=False,
    )


def _affine_from_emit_geotransform(gt: Any) -> Affine:
    vals = [float(v) for v in gt]
    if len(vals) != 6:
        raise ProviderError(
            f"EMIT geotransform must have 6 coefficients; got {len(vals)}.",
            error_code="INVALID_GEOLOCATION",
            retryable=False,
        )
    # GDAL geotransform: (origin_x, pixel_w, row_rot, origin_y, col_rot, pixel_h)
    return Affine(vals[1], vals[2], vals[0], vals[4], vals[5], vals[3])


def _check_memory_budget(height: int, width: int, bands: int, budget_mb: int) -> None:
    estimated_bytes = height * width * bands * 4
    limit_bytes = budget_mb * 1024 * 1024
    if estimated_bytes > limit_bytes:
        est_mb = estimated_bytes / (1024 * 1024)
        raise ProviderError(
            f"Normalized cube allocation ({est_mb:.1f} MB) exceeds configured memory budget "
            f"({budget_mb} MB). Supply a smaller AOI crop.",
            error_code="MEMORY_BUDGET_EXCEEDED",
            retryable=False,
        )


def orthorectify_emit_with_glt(
    reflectance: np.ndarray,
    glt_x: np.ndarray,
    glt_y: np.ndarray,
    *,
    fill_value: float = -9999.0,
    row_slice: slice | None = None,
    col_slice: slice | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Orthorectify EMIT (downtrack, crosstrack, bands) using official 1-based GLT arrays."""
    gx = glt_x[row_slice, col_slice] if (row_slice or col_slice) else glt_x
    gy = glt_y[row_slice, col_slice] if (row_slice or col_slice) else glt_y

    out_h, out_w = gx.shape
    raw_rows, raw_cols, n_bands = reflectance.shape

    out = np.full((out_h, out_w, n_bands), np.nan, dtype=np.float32)

    valid_glt = (
        (gx >= 1)
        & (gy >= 1)
        & (gx <= raw_cols)
        & (gy <= raw_rows)
    )
    if valid_glt.any():
        src_row = gy[valid_glt].astype(np.intp) - 1
        src_col = gx[valid_glt].astype(np.intp) - 1
        sampled = reflectance[src_row, src_col, :].astype(np.float32, copy=False)
        invalid_vals = ~np.isfinite(sampled) | (sampled == np.float32(fill_value))
        sampled = np.where(invalid_vals, np.nan, sampled)
        out[valid_glt] = sampled

    valid_pixel_mask = (valid_glt & np.isfinite(out).any(axis=2)).astype(np.uint8)
    return out, valid_pixel_mask


def build_emit_xarray(
    reflectance_bip: np.ndarray,
    *,
    wavelengths_nm: list[float],
    acquired_at: datetime,
    crs: CRS,
    transform: Affine,
) -> xr.DataArray:
    """Construct a georeferenced xarray DataArray with explicit (time, y, x, band) dims."""
    height, width, _ = reflectance_bip.shape
    xs = np.array([(transform @ (c + 0.5, 0.5))[0] for c in range(width)], dtype=np.float64)
    ys = np.array([(transform @ (0.5, r + 0.5))[1] for r in range(height)], dtype=np.float64)
    data_4d = reflectance_bip[np.newaxis, :, :, :]
    da = xr.DataArray(
        data_4d,
        dims=("time", "y", "x", "band"),
        coords={
            "time": [acquired_at.replace(tzinfo=None)],
            "y": ys,
            "x": xs,
            "band": np.asarray(wavelengths_nm, dtype=np.float64),
        },
        name="reflectance",
    )
    da = da.rio.set_spatial_dims(x_dim="x", y_dim="y")
    da = da.rio.write_crs(crs.to_string())
    da = da.rio.write_transform(transform)
    return da


def load_and_orthorectify_emit(
    rfl_nc_path: Path,
    *,
    mask_nc_path: Path | None = None,
    aoi: AOIInput | None = None,
    max_memory_budget_mb: int = 2048,
) -> EmitOrthorectifiedResult:
    """Read real EMIT NetCDF groups, apply 1-based GLT unless already projected, and mask fill."""
    warnings: list[str] = []

    with _open_nc(rfl_nc_path, group="sensor_band_parameters") as bp_ds:
        if "wavelengths" not in bp_ds:
            raise ProviderError(
                f"EMIT NetCDF '{rfl_nc_path.name}' missing sensor_band_parameters/wavelengths.",
                error_code="MISSING_EMIT_WAVELENGTHS",
                retryable=False,
            )
        wavelengths_arr = np.asarray(bp_ds["wavelengths"].values, dtype=float)
        if "good_wavelengths" in bp_ds:
            good_arr = [bool(int(v) == 1) for v in bp_ds["good_wavelengths"].values]
        else:
            good_arr = [True] * int(wavelengths_arr.size)
            warnings.append("good_wavelengths flag absent; marking all reported bands usable.")

    with _open_nc(rfl_nc_path, group=None) as root_ds:
        if "reflectance" not in root_ds:
            raise ProviderError(
                f"EMIT NetCDF '{rfl_nc_path.name}' missing 'reflectance' variable.",
                error_code="MISSING_EMIT_REFLECTANCE",
                retryable=False,
            )
        rfl_var = root_ds["reflectance"]
        fill_val = float(rfl_var.attrs.get("_FillValue", -9999.0))
        already_ortho = bool(root_ds.attrs.get("already_orthorectified", False)) or (
            rfl_var.dims[:2] == ("y", "x") and "geotransform" in root_ds.attrs
        )

        if "geotransform" in root_ds.attrs:
            full_transform = _affine_from_emit_geotransform(root_ds.attrs["geotransform"])
        else:
            full_transform = None

        spatial_ref_raw = root_ds.attrs.get("spatial_ref")
        crs = CRS.from_user_input(str(spatial_ref_raw)) if spatial_ref_raw else CRS.from_epsg(4326)

        if already_ortho:
            if full_transform is None:
                raise ProviderError(
                    "Already-orthorectified EMIT dataset missing root 'geotransform'.",
                    error_code="INVALID_GEOLOCATION",
                    retryable=False,
                )
            h, w, b = rfl_var.shape
            _check_memory_budget(h, w, b, max_memory_budget_mb)
            arr = np.asarray(rfl_var.values, dtype=np.float32)
            invalid = ~np.isfinite(arr) | (arr == np.float32(fill_val))
            arr = np.where(invalid, np.nan, arr)
            valid_mask = np.isfinite(arr).any(axis=2).astype(np.uint8)
            return EmitOrthorectifiedResult(
                reflectance_bip=arr,
                valid_mask=valid_mask,
                wavelengths_nm=[float(w_val) for w_val in wavelengths_arr],
                good_wavelengths=good_arr,
                crs=crs,
                transform=full_transform,
                already_orthorectified=True,
                mask_data=None,
                mask_band_names=[],
                quality_warnings=warnings,
            )

    with _open_nc(rfl_nc_path, group="location") as loc_ds:
        if "glt_x" not in loc_ds or "glt_y" not in loc_ds:
            raise ProviderError(
                f"EMIT NetCDF '{rfl_nc_path.name}' missing location/glt_x and location/glt_y.",
                error_code="MISSING_EMIT_GLT",
                retryable=False,
            )
        glt_x = np.asarray(loc_ds["glt_x"].values)
        glt_y = np.asarray(loc_ds["glt_y"].values)

        if full_transform is None:
            if "lon" not in loc_ds or "lat" not in loc_ds:
                raise ProviderError(
                    "EMIT dataset missing geotransform and location lon/lat arrays.",
                    error_code="INVALID_GEOLOCATION",
                    retryable=False,
                )
            lon_vals = np.asarray(loc_ds["lon"].values, dtype=float)
            lat_vals = np.asarray(loc_ds["lat"].values, dtype=float)
            valid_geo = np.isfinite(lon_vals) & np.isfinite(lat_vals) & (lon_vals > -180.0)
            glt_h, glt_w = glt_x.shape
            min_lon, max_lon = float(lon_vals[valid_geo].min()), float(lon_vals[valid_geo].max())
            min_lat, max_lat = float(lat_vals[valid_geo].min()), float(lat_vals[valid_geo].max())
            px_w = (max_lon - min_lon) / max(1, glt_w)
            px_h = -(max_lat - min_lat) / max(1, glt_h)
            full_transform = Affine(px_w, 0.0, min_lon, 0.0, px_h, max_lat)

    glt_h, glt_w = glt_x.shape
    row_slice = slice(0, glt_h)
    col_slice = slice(0, glt_w)
    out_transform = full_transform

    if aoi is not None:
        min_lon, min_lat, max_lon, max_lat = aoi.to_bbox()
        c0_f, r1_f = ~full_transform @ (min_lon, min_lat)
        c1_f, r0_f = ~full_transform @ (max_lon, max_lat)
        r0 = max(0, min(glt_h, int(np.floor(min(r0_f, r1_f)))))
        r1 = max(0, min(glt_h, int(np.ceil(max(r0_f, r1_f)))))
        c0 = max(0, min(glt_w, int(np.floor(min(c0_f, c1_f)))))
        c1 = max(0, min(glt_w, int(np.ceil(max(c0_f, c1_f)))))
        if r1 <= r0 or c1 <= c0:
            raise ProviderError(
                "Requested AOI does not overlap EMIT orthorectified grid.",
                error_code="NO_PIXEL_OVERLAP",
                retryable=False,
            )
        row_slice = slice(r0, r1)
        col_slice = slice(c0, c1)
        out_transform = full_transform * Affine.translation(c0, r0)

    out_h = row_slice.stop - row_slice.start
    out_w = col_slice.stop - col_slice.start
    _check_memory_budget(out_h, out_w, int(wavelengths_arr.size), max_memory_budget_mb)

    sub_gx = glt_x[row_slice, col_slice]
    sub_gy = glt_y[row_slice, col_slice]
    with _open_nc(rfl_nc_path, group=None) as root_ds:
        rfl_var = root_ds["reflectance"]
        raw_rows, raw_cols, _ = rfl_var.shape
        valid_idx = (
            (sub_gx >= 1) & (sub_gy >= 1) & (sub_gx <= raw_cols) & (sub_gy <= raw_rows)
        )
        if not valid_idx.any():
            ortho_rfl = np.full((out_h, out_w, int(wavelengths_arr.size)), np.nan, dtype=np.float32)
            valid_mask = np.zeros((out_h, out_w), dtype=np.uint8)
            r_min, c_min = 0, 0
            r_max, c_max = 0, 0
        else:
            r_min = int(sub_gy[valid_idx].min()) - 1
            r_max = int(sub_gy[valid_idx].max())
            c_min = int(sub_gx[valid_idx].min()) - 1
            c_max = int(sub_gx[valid_idx].max())
            _check_memory_budget(
                r_max - r_min,
                c_max - c_min,
                int(wavelengths_arr.size),
                max_memory_budget_mb,
            )
            raw_slice = np.asarray(
                rfl_var[r_min:r_max, c_min:c_max, :].values,
                dtype=np.float32,
            )
            shifted_gx = np.where(valid_idx, sub_gx - c_min, 0)
            shifted_gy = np.where(valid_idx, sub_gy - r_min, 0)
            ortho_rfl, valid_mask = orthorectify_emit_with_glt(
                raw_slice,
                shifted_gx,
                shifted_gy,
                fill_value=fill_val,
            )

    mask_data: np.ndarray | None = None
    mask_names: list[str] = []
    if mask_nc_path is not None and mask_nc_path.exists() and valid_idx.any():
        with _open_nc(mask_nc_path, group=None) as mask_ds:
            if "mask" in mask_ds:
                raw_mask = np.asarray(
                    mask_ds["mask"][r_min:r_max, c_min:c_max, :].values,
                    dtype=np.float32,
                )
                ortho_mask, _ = orthorectify_emit_with_glt(
                    raw_mask,
                    shifted_gx,
                    shifted_gy,
                    fill_value=fill_val,
                )
                mask_data = ortho_mask
                try:
                    with _open_nc(mask_nc_path, group="sensor_band_parameters") as mbp:
                        if "mask_bands" in mbp:
                            mask_names = [str(v) for v in mbp["mask_bands"].values]
                except ProviderError:
                    pass

    return EmitOrthorectifiedResult(
        reflectance_bip=ortho_rfl,
        valid_mask=valid_mask,
        wavelengths_nm=[float(w_val) for w_val in wavelengths_arr],
        good_wavelengths=good_arr,
        crs=crs,
        transform=out_transform,
        already_orthorectified=False,
        mask_data=mask_data,
        mask_band_names=mask_names,
        quality_warnings=warnings,
    )
