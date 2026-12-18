"""Mandatory RGB-only (B04/B03/B02) comparator for fair lead-time evaluation."""

from __future__ import annotations

import numpy as np

from app.schemas.scenes import SensorType
from app.science.config import load_science_config
from app.science.indices import aggregate_emit_window


def compute_rgb_exg(
    cube_bip: np.ndarray,
    *,
    sensor: SensorType,
    band_names: list[str],
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
) -> np.ndarray:
    """Compute Excess Green (ExG = 2*G - R - B) from calibrated B04/B03/B02 reflectance."""
    h, w, _ = cube_bip.shape
    out = np.full((h, w), np.nan, dtype=np.float32)

    if sensor == "sentinel2":
        idx = {b: i for i, b in enumerate(band_names)}
        if not {"B02", "B03", "B04"} <= set(idx.keys()):
            return out
        blue = cube_bip[:, :, idx["B02"]].astype(np.float64)
        green = cube_bip[:, :, idx["B03"]].astype(np.float64)
        red = cube_bip[:, :, idx["B04"]].astype(np.float64)
    elif sensor == "landsat":
        idx = {b: i for i, b in enumerate(band_names)}
        if not {"B2", "B3", "B4"} <= set(idx.keys()):
            return out
        blue = cube_bip[:, :, idx["B2"]].astype(np.float64)
        green = cube_bip[:, :, idx["B3"]].astype(np.float64)
        red = cube_bip[:, :, idx["B4"]].astype(np.float64)
    else:
        win_cfg = load_science_config()["emit_bandpass_windows_nm"]
        blue_f, _ = aggregate_emit_window(
            cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["blue"]["range_nm"])
        )
        green_f, _ = aggregate_emit_window(
            cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["green"]["range_nm"])
        )
        red_f, _ = aggregate_emit_window(
            cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["red"]["range_nm"])
        )
        blue = blue_f.astype(np.float64)
        green = green_f.astype(np.float64)
        red = red_f.astype(np.float64)

    valid = np.isfinite(blue) & np.isfinite(green) & np.isfinite(red)
    if valid.any():
        out[valid] = (2.0 * green[valid] - red[valid] - blue[valid]).astype(np.float32)
    return out


def detect_rgb_anomaly(
    *,
    exg_t: np.ndarray,
    ref_exg: np.ndarray,
    eligible_mask: np.ndarray,
    insufficient_history: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Flag RGB visible anomaly using frozen ExG drop threshold on matched footprint/masks."""
    rgb_cfg = load_science_config()["rgb_baseline"]
    delta_thresh = float(rgb_cfg["delta_exg_threshold"])
    min_ref_exg = float(rgb_cfg["min_ref_exg"])

    delta_exg = (exg_t - ref_exg).astype(np.float32)
    valid = (
        np.asarray(eligible_mask, dtype=bool)
        & (~np.asarray(insufficient_history, dtype=bool))
        & np.isfinite(delta_exg)
        & (ref_exg >= min_ref_exg)
    )
    flagged = valid & (delta_exg <= delta_thresh)
    return flagged, delta_exg
