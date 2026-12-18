"""Naive single-band baseline and physically grounded agricultural stress severity engine."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.schemas.scenes import SensorType
from app.science.config import load_science_config
from app.science.indices import SpectralIndices, aggregate_emit_window
from app.science.masks import ConfounderMaskResult

try:
    import spectraearth_rs as _rust_ext
except ImportError:  # pragma: no cover - optional compiled extension fallback
    _rust_ext = None


@dataclass
class SeverityResult:
    """Computed stress severity score and categorical classification."""

    score: np.ndarray  # float32 (height, width), NaN where unknown/excluded
    category_code: np.ndarray  # uint8 (0=unknown, 1=healthy, 2=mild, 3=moderate, 4=severe)
    category_counts: dict[str, int]
    ndvi_deficit: np.ndarray
    ndre_deficit: np.ndarray
    ndmi_deficit: np.ndarray
    sam_norm: np.ndarray


def compute_naive_baseline(
    *,
    cube_bip: np.ndarray,
    valid_observation_mask: np.ndarray,
    sensor: SensorType,
    band_names: list[str],
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
) -> np.ndarray:
    """Evaluate single-band red threshold over valid observations without confounder filtering."""
    cfg = load_science_config()
    base_cfg = cfg["naive_baseline"]
    h, w, _ = cube_bip.shape

    if sensor == "sentinel2":
        band_id = str(base_cfg["band"])
        if band_id not in band_names:
            return np.zeros((h, w), dtype=bool)
        red = cube_bip[:, :, band_names.index(band_id)]
    elif sensor == "landsat":
        if "B4" not in band_names:
            return np.zeros((h, w), dtype=bool)
        red = cube_bip[:, :, band_names.index("B4")]
    else:
        win_name = str(base_cfg["emit_window"])
        win_range = tuple(cfg["emit_bandpass_windows_nm"][win_name]["range_nm"])
        red, _ = aggregate_emit_window(cube_bip, wavelengths_nm, valid_band_mask, win_range)

    thresh = float(base_cfg["threshold"])
    op = str(base_cfg["operator"])
    valid = np.asarray(valid_observation_mask, dtype=bool) & np.isfinite(red)
    if op == "<=":
        return valid & (red <= thresh)
    return valid & (red >= thresh)


def _scaled_deficit(
    arr: np.ndarray,
    *,
    healthy: float,
    stressed: float,
) -> np.ndarray:
    denom = healthy - stressed
    out = np.full(arr.shape, np.nan, dtype=np.float32)
    valid = np.isfinite(arr)
    if valid.any() and abs(denom) > 1e-6:
        raw = (healthy - arr[valid].astype(np.float64)) / denom
        out[valid] = np.clip(raw, 0.0, 1.0).astype(np.float32)
    return out


def compute_severity(
    *,
    indices: SpectralIndices,
    sam_angle: np.ndarray,
    mask_result: ConfounderMaskResult,
    use_rust: bool = True,
) -> SeverityResult:
    """Compute stress severity score [0, 1] and categories for eligible pixels."""
    sev_cfg = load_science_config()["severity"]
    weights = sev_cfg["weights"]
    targets = sev_cfg["reference_targets"]
    thresholds = sev_cfg["thresholds"]
    cat_names = {int(k): str(v) for k, v in sev_cfg["categories"].items()}

    h, w = indices.ndvi.shape
    if (
        use_rust
        and _rust_ext is not None
        and hasattr(_rust_ext, "compute_severity_f32")
        and (h * w) >= 64
    ):
        targets_arr = np.array(
            [
                float(targets["ndvi_healthy"]),
                float(targets["ndvi_stressed"]),
                float(targets["ndre_healthy"]),
                float(targets["ndre_stressed"]),
                float(targets["ndmi_healthy"]),
                float(targets["ndmi_stressed"]),
                float(targets["sam_max_rad"]),
            ],
            dtype=np.float64,
        )
        weights_arr = np.array(
            [
                float(weights["ndvi_deficit"]),
                float(weights["ndre_deficit"]),
                float(weights["ndmi_deficit"]),
                float(weights["sam_norm"]),
            ],
            dtype=np.float64,
        )
        thresh_arr = np.array(
            [
                float(thresholds["healthy_max"]),
                float(thresholds["mild_max"]),
                float(thresholds["moderate_max"]),
            ],
            dtype=np.float64,
        )
        score, cat, ndvi_def, ndre_def, ndmi_def, sam_norm, raw_counts = (
            _rust_ext.compute_severity_f32(
                np.ascontiguousarray(indices.ndvi, dtype=np.float32),
                np.ascontiguousarray(indices.ndre, dtype=np.float32),
                np.ascontiguousarray(indices.ndmi, dtype=np.float32),
                np.ascontiguousarray(sam_angle, dtype=np.float32),
                np.ascontiguousarray(mask_result.eligible_mask, dtype=bool),
                targets_arr,
                weights_arr,
                thresh_arr,
                max_threads=4,
            )
        )
        counts = {
            label: int(raw_counts[code]) if 0 <= code < len(raw_counts) else 0
            for code, label in cat_names.items()
        }
        return SeverityResult(
            score=score,
            category_code=cat,
            category_counts=counts,
            ndvi_deficit=ndvi_def,
            ndre_deficit=ndre_def,
            ndmi_deficit=ndmi_def,
            sam_norm=sam_norm,
        )
    ndvi_def = _scaled_deficit(
        indices.ndvi,
        healthy=float(targets["ndvi_healthy"]),
        stressed=float(targets["ndvi_stressed"]),
    )
    ndre_def = _scaled_deficit(
        indices.ndre,
        healthy=float(targets["ndre_healthy"]),
        stressed=float(targets["ndre_stressed"]),
    )
    ndmi_def = _scaled_deficit(
        indices.ndmi,
        healthy=float(targets["ndmi_healthy"]),
        stressed=float(targets["ndmi_stressed"]),
    )

    sam_norm = np.full((h, w), np.nan, dtype=np.float32)
    sam_valid = np.isfinite(sam_angle)
    if sam_valid.any():
        sam_norm[sam_valid] = np.clip(
            sam_angle[sam_valid].astype(np.float64) / float(targets["sam_max_rad"]),
            0.0,
            1.0,
        ).astype(np.float32)

    components = [
        (ndvi_def, float(weights["ndvi_deficit"])),
        (ndre_def, float(weights["ndre_deficit"])),
        (ndmi_def, float(weights["ndmi_deficit"])),
        (sam_norm, float(weights["sam_norm"])),
    ]

    weighted_sum = np.zeros((h, w), dtype=np.float64)
    weight_sum = np.zeros((h, w), dtype=np.float64)
    for comp, wt in components:
        fin = np.isfinite(comp)
        weighted_sum[fin] += comp[fin].astype(np.float64) * wt
        weight_sum[fin] += wt

    eligible = np.asarray(mask_result.eligible_mask, dtype=bool)
    scorable = eligible & (weight_sum > 0.5)

    score = np.full((h, w), np.nan, dtype=np.float32)
    if scorable.any():
        score[scorable] = np.clip(weighted_sum[scorable] / weight_sum[scorable], 0.0, 1.0).astype(
            np.float32
        )

    cat = np.zeros((h, w), dtype=np.uint8)
    h_max = float(thresholds["healthy_max"])
    m_max = float(thresholds["mild_max"])
    mod_max = float(thresholds["moderate_max"])

    cat[scorable & (score < h_max)] = 1
    cat[scorable & (score >= h_max) & (score < m_max)] = 2
    cat[scorable & (score >= m_max) & (score < mod_max)] = 3
    cat[scorable & (score >= mod_max)] = 4

    counts: dict[str, int] = {}
    for code, label in cat_names.items():
        counts[label] = int((cat == code).sum())

    return SeverityResult(
        score=score,
        category_code=cat,
        category_counts=counts,
        ndvi_deficit=ndvi_def,
        ndre_deficit=ndre_def,
        ndmi_deficit=ndmi_def,
        sam_norm=sam_norm,
    )
