"""Sensor-specific radiometric calibration and Sentinel-2 baseline handling."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

_REPO_ROOT = Path(__file__).resolve().parents[4]
_SENSORS_CONFIG_PATH = _REPO_ROOT / "configs" / "sensors.json"


@lru_cache(maxsize=1)
def load_sensors_config() -> dict[str, Any]:
    """Load versioned sensor calibration and band metadata from configs/sensors.json."""
    return json.loads(_SENSORS_CONFIG_PATH.read_text(encoding="utf-8"))


def get_sentinel2_spectral_bands() -> tuple[str, ...]:
    cfg = load_sensors_config()["sentinel2"]
    return tuple(str(b) for b in cfg["spectral_bands"])


def get_sentinel2_band_centers_nm() -> dict[str, float]:
    cfg = load_sensors_config()["sentinel2"]
    return {str(k): float(v) for k, v in cfg["band_centers_nm"].items()}


def get_sentinel2_scl_classes() -> dict[int, str]:
    cfg = load_sensors_config()["sentinel2"]
    return {int(k): str(v) for k, v in cfg["scl_classes"].items()}


@dataclass(frozen=True)
class CalibrationParams:
    """Resolved linear reflectance calibration parameters: reflectance = dn * scale + offset."""

    scale: float
    offset: float
    already_calibrated: bool
    source_note: str


def parse_processing_baseline(version: str | None) -> float | None:
    """Parse Sentinel-2 processing baseline (e.g., '05.11', 'N0511', '03.01') to float."""
    if not version:
        return None
    cleaned = version.strip().upper().lstrip("N")
    match = re.match(r"^(\d{1,2})\.(\d{1,2})$", cleaned)
    if match:
        return float(f"{int(match.group(1))}.{int(match.group(2)):02d}")
    digits = re.match(r"^(\d{4})$", cleaned)
    if digits:
        return float(f"{int(cleaned[:2])}.{int(cleaned[2:]):02d}")
    try:
        return float(cleaned)
    except ValueError:
        return None


def resolve_sentinel2_calibration(
    *,
    version: str | None,
    dtype: np.dtype[Any] | str,
    gdal_scale: float = 1.0,
    gdal_offset: float = 0.0,
    manifest_scale: float | None = None,
    manifest_offset: float | None = None,
) -> CalibrationParams:
    """Determine Sentinel-2 L2A scale/offset without double-applying baseline offsets."""
    np_dtype = np.dtype(dtype)
    if np_dtype.kind == "f":
        return CalibrationParams(
            scale=1.0,
            offset=0.0,
            already_calibrated=True,
            source_note="floating-point input treated as calibrated reflectance",
        )

    if abs(gdal_scale - 1.0) > 1e-12 or abs(gdal_offset) > 1e-12:
        return CalibrationParams(
            scale=float(gdal_scale),
            offset=float(gdal_offset),
            already_calibrated=False,
            source_note="GDAL raster metadata scale/offset",
        )

    if manifest_scale is not None and manifest_offset is not None:
        return CalibrationParams(
            scale=float(manifest_scale),
            offset=float(manifest_offset),
            already_calibrated=False,
            source_note="manifest explicit scale/offset",
        )

    cal_cfg = load_sensors_config()["sentinel2"]["calibration"]
    cutoff = float(cal_cfg["baseline_cutoff"])
    baseline = parse_processing_baseline(version)

    if baseline is not None and baseline < cutoff:
        return CalibrationParams(
            scale=float(cal_cfg["pre_pb4_scale"]),
            offset=float(cal_cfg["pre_pb4_offset"]),
            already_calibrated=False,
            source_note=f"Sentinel-2 L2A processing baseline {baseline:.2f} (< {cutoff:.2f})",
        )

    return CalibrationParams(
        scale=float(cal_cfg["pb4_plus_scale"]),
        offset=float(cal_cfg["pb4_plus_offset"]),
        already_calibrated=False,
        source_note=(
            f"Sentinel-2 L2A processing baseline {baseline:.2f} (>= {cutoff:.2f})"
            if baseline is not None
            else "Sentinel-2 L2A default PB >= 04.00"
        ),
    )


def calibrate_reflectance(
    raw_array: np.ndarray,
    *,
    nodata: float | int | None,
    scale: float,
    offset: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Convert raw values to float32 calibrated reflectance, keeping NoData distinct from 0."""
    arr = np.asarray(raw_array)
    valid = np.isfinite(arr)
    if nodata is not None:
        if isinstance(nodata, float) and np.isnan(nodata):
            pass
        else:
            valid &= arr != nodata

    calibrated = np.full(arr.shape, np.nan, dtype=np.float32)
    if valid.any():
        calibrated[valid] = (arr[valid].astype(np.float64) * scale + offset).astype(np.float32)
    return calibrated, valid
