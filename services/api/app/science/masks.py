"""Quality masks, band exclusion flags, and explainable confounder rejection."""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntFlag

import numpy as np

from app.schemas.scenes import SensorType
from app.science.config import load_science_config
from app.science.indices import SpectralIndices, aggregate_emit_window

try:
    import spectraearth_rs as _rust_ext
except ImportError:  # pragma: no cover - optional compiled extension fallback
    _rust_ext = None


class ExclusionBit(IntFlag):
    """Bitmask flags describing why a pixel is excluded from agricultural stress analysis."""

    NONE = 0
    NODATA = 1 << 0
    CLOUD = 1 << 1
    SHADOW = 1 << 2
    WATER = 1 << 3
    SNOW_ICE = 1 << 4
    EMIT_QUALITY = 1 << 5
    BRIGHT_ROOF = 1 << 6
    BARE_SOIL = 1 << 7
    INSUFFICIENT_BANDS = 1 << 8


REASON_CODES: dict[ExclusionBit, str] = {
    ExclusionBit.NODATA: "NODATA_OR_DEFECTIVE",
    ExclusionBit.CLOUD: "CLOUD_MASKED",
    ExclusionBit.SHADOW: "CLOUD_OR_CAST_SHADOW",
    ExclusionBit.WATER: "WATER_BODY_EXCLUDED",
    ExclusionBit.SNOW_ICE: "SNOW_OR_ICE_EXCLUDED",
    ExclusionBit.EMIT_QUALITY: "EMIT_QUALITY_FLAGGED",
    ExclusionBit.BRIGHT_ROOF: "BRIGHT_ROOF_OR_IMPERVIOUS",
    ExclusionBit.BARE_SOIL: "BARE_SOIL_OR_FALLOW",
    ExclusionBit.INSUFFICIENT_BANDS: "INSUFFICIENT_VALID_BANDS",
}


def decode_reason_bitmask(mask_val: int) -> list[str]:
    """Decode an integer ExclusionBit bitmask into ordered typed reason strings."""
    if mask_val == 0:
        return []
    reasons: list[str] = []
    for bit, code in REASON_CODES.items():
        if mask_val & int(bit):
            reasons.append(code)
    return reasons


@dataclass
class ConfounderMaskResult:
    """Outputs of sensor quality and confounder filtering."""

    bitmask: np.ndarray  # uint16 (height, width)
    valid_observation_mask: np.ndarray  # bool: non-NoData/cloud/shadow/water/snow
    eligible_mask: np.ndarray  # bool: valid_observation_mask AND not bright_roof/bare_soil
    valid_coverage_pct: float
    eligible_coverage_pct: float
    reason_counts: dict[str, int]


def compute_valid_wavelength_mask(
    wavelengths_nm: list[float],
    good_wavelengths: list[bool],
    sensor: SensorType,
) -> np.ndarray:
    """Return per-band boolean mask separating bad/water-vapor bands from pixel exclusion."""
    good = np.asarray(good_wavelengths, dtype=bool)
    if sensor in {"sentinel2", "landsat"}:
        return good

    wl = np.asarray(wavelengths_nm, dtype=np.float64)
    h2o_windows = load_science_config()["emit_water_vapor_exclusion_nm"]
    usable = good.copy()
    for low_nm, high_nm in h2o_windows:
        usable &= ~((wl >= float(low_nm)) & (wl <= float(high_nm)))
    return usable


def _extract_confounder_channels(
    cube_bip: np.ndarray,
    *,
    sensor: SensorType,
    band_names: list[str],
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Extract (blue, green, red, swir1) 2D arrays uniformly for Sentinel-2 and EMIT."""
    h, w, _ = cube_bip.shape
    nan_arr = np.full((h, w), np.nan, dtype=np.float32)

    if sensor == "sentinel2":
        idx_map = {b: i for i, b in enumerate(band_names)}
        blue = cube_bip[:, :, idx_map["B02"]] if "B02" in idx_map else nan_arr
        green = cube_bip[:, :, idx_map["B03"]] if "B03" in idx_map else nan_arr
        red = cube_bip[:, :, idx_map["B04"]] if "B04" in idx_map else nan_arr
        swir1 = cube_bip[:, :, idx_map["B11"]] if "B11" in idx_map else nan_arr
        return blue, green, red, swir1

    if sensor == "landsat":
        idx_map = {b: i for i, b in enumerate(band_names)}
        blue = cube_bip[:, :, idx_map["B2"]] if "B2" in idx_map else nan_arr
        green = cube_bip[:, :, idx_map["B3"]] if "B3" in idx_map else nan_arr
        red = cube_bip[:, :, idx_map["B4"]] if "B4" in idx_map else nan_arr
        swir1 = cube_bip[:, :, idx_map["B6"]] if "B6" in idx_map else nan_arr
        return blue, green, red, swir1

    win_cfg = load_science_config()["emit_bandpass_windows_nm"]
    blue, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["blue"]["range_nm"])
    )
    green, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["green"]["range_nm"])
    )
    red, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["red"]["range_nm"])
    )
    swir1, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(win_cfg["swir1"]["range_nm"])
    )
    return blue, green, red, swir1


def compute_confounder_masks(
    *,
    cube_bip: np.ndarray,
    quality_class: np.ndarray,
    valid_data_mask: np.ndarray,
    sensor: SensorType,
    band_names: list[str],
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
    indices: SpectralIndices,
    sam_angle: np.ndarray,
    historical_max_ndvi: np.ndarray | None = None,
    use_rust: bool = True,
) -> ConfounderMaskResult:
    """Apply quality class exclusions and spectral+persistence confounder rejection."""
    cfg = load_science_config()
    h, w, _ = cube_bip.shape

    if (
        use_rust
        and sensor != "landsat"
        and _rust_ext is not None
        and hasattr(_rust_ext, "compute_confounder_masks_f32")
        and (h * w) >= 64
    ):
        blue, green, red, swir1 = _extract_confounder_channels(
            cube_bip,
            sensor=sensor,
            band_names=band_names,
            wavelengths_nm=wavelengths_nm,
            valid_band_mask=valid_band_mask,
        )
        scl_lut = np.zeros(256, dtype=np.uint16)
        if sensor == "sentinel2":
            scl_pol = cfg["scl_policy"]
            for code in scl_pol["excluded_nodata"]:
                if 0 <= int(code) < 256:
                    scl_lut[int(code)] |= int(ExclusionBit.NODATA)
            for code in scl_pol["excluded_cloud"]:
                if 0 <= int(code) < 256:
                    scl_lut[int(code)] |= int(ExclusionBit.CLOUD)
            for code in scl_pol["excluded_shadow"]:
                if 0 <= int(code) < 256:
                    scl_lut[int(code)] |= int(ExclusionBit.SHADOW)
            for code in scl_pol["excluded_water"]:
                if 0 <= int(code) < 256:
                    scl_lut[int(code)] |= int(ExclusionBit.WATER)
            for code in scl_pol["excluded_snow_ice"]:
                if 0 <= int(code) < 256:
                    scl_lut[int(code)] |= int(ExclusionBit.SNOW_ICE)

        roof_cfg = cfg["confounders"]["bright_roof"]
        soil_cfg = cfg["confounders"]["bare_soil"]
        roof_params = np.array(
            [
                float(roof_cfg["blue_min"]),
                float(roof_cfg["red_min"]),
                float(roof_cfg["visible_mean_min"]),
                float(roof_cfg["swir1_min"]),
                float(roof_cfg["ndvi_max"]),
                float(roof_cfg["historical_crop_ndvi_min"]),
            ],
            dtype=np.float64,
        )
        soil_params = np.array(
            [
                float(soil_cfg["ndvi_max"]),
                float(soil_cfg["ndre_max"]),
                float(soil_cfg["bsi_min"]),
                float(soil_cfg["historical_crop_ndvi_min"]),
            ],
            dtype=np.float64,
        )
        hist_arg = (
            np.ascontiguousarray(historical_max_ndvi, dtype=np.float32)
            if historical_max_ndvi is not None
            else None
        )
        bitmask, valid_obs, eligible, raw_reasons = _rust_ext.compute_confounder_masks_f32(
            np.ascontiguousarray(cube_bip, dtype=np.float32),
            np.ascontiguousarray(quality_class, dtype=np.int32),
            np.ascontiguousarray(valid_data_mask, dtype=bool),
            sensor == "sentinel2",
            np.ascontiguousarray(blue, dtype=np.float32),
            np.ascontiguousarray(green, dtype=np.float32),
            np.ascontiguousarray(red, dtype=np.float32),
            np.ascontiguousarray(swir1, dtype=np.float32),
            np.ascontiguousarray(indices.ndvi, dtype=np.float32),
            np.ascontiguousarray(indices.ndre, dtype=np.float32),
            np.ascontiguousarray(indices.bsi, dtype=np.float32),
            np.ascontiguousarray(sam_angle, dtype=np.float32),
            hist_arg,
            scl_lut,
            roof_params,
            soil_params,
            max_threads=4,
        )
        total_px = max(1, h * w)
        reason_counts: dict[str, int] = {}
        for bit, code in REASON_CODES.items():
            bit_idx = int(bit).bit_length() - 1
            cnt = int(raw_reasons[bit_idx]) if 0 <= bit_idx < len(raw_reasons) else 0
            if cnt > 0:
                reason_counts[code] = cnt
        return ConfounderMaskResult(
            bitmask=bitmask,
            valid_observation_mask=valid_obs,
            eligible_mask=eligible,
            valid_coverage_pct=round((int(valid_obs.sum()) / total_px) * 100.0, 2),
            eligible_coverage_pct=round((int(eligible.sum()) / total_px) * 100.0, 2),
            reason_counts=reason_counts,
        )

    bitmask = np.zeros((h, w), dtype=np.uint16)

    q_arr = np.asarray(quality_class, dtype=np.int32)
    valid_data = np.asarray(valid_data_mask, dtype=bool) & np.isfinite(cube_bip).any(axis=2)

    if sensor in {"sentinel2", "landsat"}:
        scl_pol = cfg["scl_policy"]
        nodata_mask = (~valid_data) | np.isin(q_arr, scl_pol["excluded_nodata"])
        cloud_mask = np.isin(q_arr, scl_pol["excluded_cloud"])
        shadow_mask = np.isin(q_arr, scl_pol["excluded_shadow"])
        water_mask = np.isin(q_arr, scl_pol["excluded_water"])
        snow_mask = np.isin(q_arr, scl_pol["excluded_snow_ice"])
        emit_q_mask = np.zeros((h, w), dtype=bool)
    else:
        nodata_mask = ~valid_data
        emit_q_mask = q_arr == 0
        cloud_mask = np.zeros((h, w), dtype=bool)
        shadow_mask = np.zeros((h, w), dtype=bool)
        water_mask = np.zeros((h, w), dtype=bool)
        snow_mask = np.zeros((h, w), dtype=bool)

    bitmask[nodata_mask] |= int(ExclusionBit.NODATA)
    bitmask[cloud_mask] |= int(ExclusionBit.CLOUD)
    bitmask[shadow_mask] |= int(ExclusionBit.SHADOW)
    bitmask[water_mask] |= int(ExclusionBit.WATER)
    bitmask[snow_mask] |= int(ExclusionBit.SNOW_ICE)
    bitmask[emit_q_mask] |= int(ExclusionBit.EMIT_QUALITY)

    base_valid = ~(nodata_mask | cloud_mask | shadow_mask | water_mask | snow_mask | emit_q_mask)

    insufficient_bands = base_valid & (
        ~np.isfinite(indices.ndvi) | ~np.isfinite(sam_angle)
    )
    bitmask[insufficient_bands] |= int(ExclusionBit.INSUFFICIENT_BANDS)
    valid_obs = base_valid & (~insufficient_bands)

    # Extract spectral confounder channels and apply historical crop persistence guard.
    blue, green, red, swir1 = _extract_confounder_channels(
        cube_bip,
        sensor=sensor,
        band_names=band_names,
        wavelengths_nm=wavelengths_nm,
        valid_band_mask=valid_band_mask,
    )
    visible_mean = (
        blue.astype(np.float64) + green.astype(np.float64) + red.astype(np.float64)
    ) / 3.0

    roof_cfg = cfg["confounders"]["bright_roof"]
    soil_cfg = cfg["confounders"]["bare_soil"]

    if historical_max_ndvi is not None:
        hist = np.asarray(historical_max_ndvi, dtype=np.float32)
        has_crop_history_roof = np.isfinite(hist) & (
            hist >= float(roof_cfg["historical_crop_ndvi_min"])
        )
        has_crop_history_soil = np.isfinite(hist) & (
            hist >= float(soil_cfg["historical_crop_ndvi_min"])
        )
    else:
        has_crop_history_roof = np.zeros((h, w), dtype=bool)
        has_crop_history_soil = np.zeros((h, w), dtype=bool)

    bright_roof = (
        valid_obs
        & np.isfinite(blue)
        & np.isfinite(red)
        & np.isfinite(swir1)
        & (blue >= float(roof_cfg["blue_min"]))
        & (red >= float(roof_cfg["red_min"]))
        & (visible_mean >= float(roof_cfg["visible_mean_min"]))
        & (swir1 >= float(roof_cfg["swir1_min"]))
        & (indices.ndvi <= float(roof_cfg["ndvi_max"]))
        & (~has_crop_history_roof)
    )

    ndre_soil_ok = (
        np.ones((h, w), dtype=bool)
        if sensor == "landsat"
        else (np.isfinite(indices.ndre) & (indices.ndre <= float(soil_cfg["ndre_max"])))
    )
    bare_soil = (
        valid_obs
        & (~bright_roof)
        & np.isfinite(indices.bsi)
        & (indices.ndvi <= float(soil_cfg["ndvi_max"]))
        & ndre_soil_ok
        & (indices.bsi >= float(soil_cfg["bsi_min"]))
        & (~has_crop_history_soil)
    )

    bitmask[bright_roof] |= int(ExclusionBit.BRIGHT_ROOF)
    bitmask[bare_soil] |= int(ExclusionBit.BARE_SOIL)

    eligible = valid_obs & (~bright_roof) & (~bare_soil)

    total_px = max(1, h * w)
    reason_counts: dict[str, int] = {}
    for bit, code in REASON_CODES.items():
        cnt = int(((bitmask & int(bit)) > 0).sum())
        if cnt > 0:
            reason_counts[code] = cnt

    return ConfounderMaskResult(
        bitmask=bitmask,
        valid_observation_mask=valid_obs,
        eligible_mask=eligible,
        valid_coverage_pct=round((int(valid_obs.sum()) / total_px) * 100.0, 2),
        eligible_coverage_pct=round((int(eligible.sum()) / total_px) * 100.0, 2),
        reason_counts=reason_counts,
    )
