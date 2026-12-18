"""Calibrated spectral indices and EMIT bandpass feature calculations."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.science.config import load_science_config

try:
    import spectraearth_rs as _rust_ext
except ImportError:  # pragma: no cover - optional compiled extension fallback
    _rust_ext = None
 

@dataclass
class SpectralIndices:
    """Computed 2D float32 vegetation and soil spectral indices (NaN where invalid)."""

    ndvi: np.ndarray
    ndre: np.ndarray
    ndmi: np.ndarray
    ci_red_edge: np.ndarray
    bsi: np.ndarray
    red_edge_slope: np.ndarray | None = None


def safe_norm_diff(a: np.ndarray, b: np.ndarray, *, eps: float = 1e-6) -> np.ndarray:
    """Compute (a - b) / (a + b) safely, returning NaN for non-finite or zero-sum pixels."""
    a_f = np.asarray(a, dtype=np.float64)
    b_f = np.asarray(b, dtype=np.float64)
    num = a_f - b_f
    den = a_f + b_f
    valid = np.isfinite(a_f) & np.isfinite(b_f) & (np.abs(den) > eps)
    out = np.full(a_f.shape, np.nan, dtype=np.float32)
    if valid.any():
        out[valid] = (num[valid] / den[valid]).astype(np.float32)
    return out


def safe_ratio_minus_one(a: np.ndarray, b: np.ndarray, *, eps: float = 1e-4) -> np.ndarray:
    """Compute (a / b) - 1 safely for red-edge chlorophyll index."""
    a_f = np.asarray(a, dtype=np.float64)
    b_f = np.asarray(b, dtype=np.float64)
    valid = np.isfinite(a_f) & np.isfinite(b_f) & (b_f > eps)
    out = np.full(a_f.shape, np.nan, dtype=np.float32)
    if valid.any():
        out[valid] = ((a_f[valid] / b_f[valid]) - 1.0).astype(np.float32)
    return out


def _empty_nan(shape: tuple[int, int]) -> np.ndarray:
    return np.full(shape, np.nan, dtype=np.float32)


def compute_sentinel2_indices(
    cube_bip: np.ndarray,
    band_names: list[str],
    *,
    use_rust: bool = True,
) -> SpectralIndices:
    """Compute NDVI, NDRE, NDMI, CI_red_edge, and BSI from calibrated Sentinel-2 L2A bands."""
    h, w, _ = cube_bip.shape
    idx_map = {name: i for i, name in enumerate(band_names)}

    if (
        use_rust
        and _rust_ext is not None
        and hasattr(_rust_ext, "compute_sentinel2_indices_f32")
        and (h * w) >= 64
    ):
        cube_f32 = np.ascontiguousarray(cube_bip, dtype=np.float32)
        ndvi, ndre, ndmi, ci_re, bsi = _rust_ext.compute_sentinel2_indices_f32(
            cube_f32,
            idx_map.get("B02", -1),
            idx_map.get("B04", -1),
            idx_map.get("B05", -1),
            idx_map.get("B08", -1),
            idx_map.get("B8A", -1),
            idx_map.get("B11", -1),
            max_threads=4,
        )
        return SpectralIndices(
            ndvi=ndvi,
            ndre=ndre,
            ndmi=ndmi,
            ci_red_edge=ci_re,
            bsi=bsi,
            red_edge_slope=None,
        )

    def _band(name: str) -> np.ndarray | None:
        pos = idx_map.get(name)
        return cube_bip[:, :, pos] if pos is not None else None

    b02 = _band("B02")
    b04 = _band("B04")
    b05 = _band("B05")
    b08 = _band("B08")
    b8a = _band("B8A")
    b11 = _band("B11")

    ndvi = safe_norm_diff(b08, b04) if (b08 is not None and b04 is not None) else _empty_nan((h, w))
    ndre = safe_norm_diff(b8a, b05) if (b8a is not None and b05 is not None) else _empty_nan((h, w))
    ndmi = safe_norm_diff(b8a, b11) if (b8a is not None and b11 is not None) else _empty_nan((h, w))
    ci_re = (
        safe_ratio_minus_one(b8a, b05)
        if (b8a is not None and b05 is not None)
        else _empty_nan((h, w))
    )

    if b11 is not None and b04 is not None and b08 is not None and b02 is not None:
        bsi_num = b11.astype(np.float64) + b04.astype(np.float64)
        bsi_den = b08.astype(np.float64) + b02.astype(np.float64)
        bsi = safe_norm_diff(bsi_num, bsi_den)
    else:
        bsi = _empty_nan((h, w))

    return SpectralIndices(
        ndvi=ndvi,
        ndre=ndre,
        ndmi=ndmi,
        ci_red_edge=ci_re,
        bsi=bsi,
        red_edge_slope=None,
    )


def compute_landsat_indices(
    cube_bip: np.ndarray,
    band_names: list[str],
) -> SpectralIndices:
    """Compute NDVI, NDMI, and BSI from Landsat 8/9 C2 L2 bands.

    Landsat 8/9 lacks a red-edge band (705 nm), so NDRE, CI_red_edge, and
    red_edge_slope are honestly returned as NaN / None.
    """
    h, w, _ = cube_bip.shape
    idx_map = {name: i for i, name in enumerate(band_names)}

    def _band(name: str) -> np.ndarray | None:
        pos = idx_map.get(name)
        return cube_bip[:, :, pos] if pos is not None else None

    b2 = _band("B2")
    b4 = _band("B4")
    b5 = _band("B5")
    b6 = _band("B6")

    ndvi = safe_norm_diff(b5, b4) if (b5 is not None and b4 is not None) else _empty_nan((h, w))
    ndmi = safe_norm_diff(b5, b6) if (b5 is not None and b6 is not None) else _empty_nan((h, w))

    if b6 is not None and b4 is not None and b5 is not None and b2 is not None:
        bsi_num = b6.astype(np.float64) + b4.astype(np.float64)
        bsi_den = b5.astype(np.float64) + b2.astype(np.float64)
        bsi = safe_norm_diff(bsi_num, bsi_den)
    else:
        bsi = _empty_nan((h, w))

    return SpectralIndices(
        ndvi=ndvi,
        ndre=_empty_nan((h, w)),
        ndmi=ndmi,
        ci_red_edge=_empty_nan((h, w)),
        bsi=bsi,
        red_edge_slope=None,
    )


def aggregate_emit_window(
    cube_bip: np.ndarray,
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
    window_nm: tuple[float, float],
) -> tuple[np.ndarray, float | None]:
    """Average valid EMIT wavelengths inside [low_nm, high_nm]; returns (2D array, mean_nm)."""
    h, w, _ = cube_bip.shape
    wl = np.asarray(wavelengths_nm, dtype=np.float64)
    in_win = valid_band_mask & (wl >= window_nm[0]) & (wl <= window_nm[1])
    if not in_win.any():
        return _empty_nan((h, w)), None

    sub = cube_bip[:, :, in_win].astype(np.float64, copy=False)
    finite = np.isfinite(sub)
    counts = finite.sum(axis=2)
    summed = np.where(finite, sub, 0.0).sum(axis=2)
    out = np.full((h, w), np.nan, dtype=np.float32)
    ok = counts > 0
    if ok.any():
        out[ok] = (summed[ok] / counts[ok]).astype(np.float32)
    mean_nm = float(wl[in_win].mean())
    return out, mean_nm


def compute_emit_indices(
    cube_bip: np.ndarray,
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
    *,
    use_rust: bool = True,
) -> SpectralIndices:
    """Compute bandpass-aggregated NDVI, NDRE, NDMI, CI_red_edge, BSI, and red-edge slope."""
    cfg = load_science_config()["emit_bandpass_windows_nm"]
    h, w, _ = cube_bip.shape

    if (
        use_rust
        and _rust_ext is not None
        and hasattr(_rust_ext, "compute_emit_indices_f32")
        and (h * w) >= 64
    ):
        wl = np.asarray(wavelengths_nm, dtype=np.float64)
        v_mask = np.ascontiguousarray(valid_band_mask, dtype=bool)

        def _win_mask(key: str) -> np.ndarray:
            lo, hi = cfg[key]["range_nm"]
            return np.ascontiguousarray(v_mask & (wl >= float(lo)) & (wl <= float(hi)), dtype=bool)

        blue_m = _win_mask("blue")
        red_m = _win_mask("red")
        re_low_m = _win_mask("red_edge_low")
        re_high_m = _win_mask("red_edge_high")
        nir_m = _win_mask("nir")
        swir1_m = _win_mask("swir1")
        re_low_nm = float(wl[re_low_m].mean()) if re_low_m.any() else None
        re_high_nm = float(wl[re_high_m].mean()) if re_high_m.any() else None

        cube_f32 = np.ascontiguousarray(cube_bip, dtype=np.float32)
        ndvi, ndre, ndmi, ci_re, bsi, slope = _rust_ext.compute_emit_indices_f32(
            cube_f32,
            blue_m,
            red_m,
            re_low_m,
            re_high_m,
            nir_m,
            swir1_m,
            re_low_nm=re_low_nm,
            re_high_nm=re_high_nm,
            max_threads=4,
        )
        return SpectralIndices(
            ndvi=ndvi,
            ndre=ndre,
            ndmi=ndmi,
            ci_red_edge=ci_re,
            bsi=bsi,
            red_edge_slope=slope,
        )

    blue, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(cfg["blue"]["range_nm"])
    )
    red, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(cfg["red"]["range_nm"])
    )
    re_low, re_low_nm = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(cfg["red_edge_low"]["range_nm"])
    )
    re_high, re_high_nm = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(cfg["red_edge_high"]["range_nm"])
    )
    nir, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(cfg["nir"]["range_nm"])
    )
    swir1, _ = aggregate_emit_window(
        cube_bip, wavelengths_nm, valid_band_mask, tuple(cfg["swir1"]["range_nm"])
    )

    ndvi = safe_norm_diff(nir, red)
    ndre = safe_norm_diff(nir, re_low)
    ndmi = safe_norm_diff(nir, swir1)
    ci_re = safe_ratio_minus_one(nir, re_low)
    bsi = safe_norm_diff(
        swir1.astype(np.float64) + red.astype(np.float64),
        nir.astype(np.float64) + blue.astype(np.float64),
    )

    red_edge_slope = _empty_nan((h, w))
    if re_low_nm is not None and re_high_nm is not None and (re_high_nm - re_low_nm) > 1.0:
        valid_slope = np.isfinite(re_high) & np.isfinite(re_low)
        if valid_slope.any():
            red_edge_slope[valid_slope] = (
                (re_high[valid_slope] - re_low[valid_slope]) / (re_high_nm - re_low_nm)
            ).astype(np.float32)

    return SpectralIndices(
        ndvi=ndvi,
        ndre=ndre,
        ndmi=ndmi,
        ci_red_edge=ci_re,
        bsi=bsi,
        red_edge_slope=red_edge_slope,
    )
