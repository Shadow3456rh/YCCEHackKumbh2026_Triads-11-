"""Quality-aware Spectral Angle Mapper (SAM) with optional bounded-thread Rust acceleration."""

from __future__ import annotations

from typing import Literal

import numpy as np

from app.schemas.scenes import SensorType
from app.science.config import load_science_config

try:
    import spectraearth_rs as _rust_ext
except ImportError:  # pragma: no cover - optional compiled extension fallback
    _rust_ext = None


def is_rust_available() -> bool:
    """Return True when the compiled PyO3 Rust module is loaded."""
    return _rust_ext is not None


def get_active_science_engine(
    configured: Literal["auto", "rust", "python"] = "auto",
) -> Literal["rust", "python"]:
    """Resolve effective array kernel backend with transparent Python fallback."""
    if configured == "python":
        return "python"
    if configured == "rust":
        return "rust" if _rust_ext is not None else "python"
    return "rust" if _rust_ext is not None else "python"


def build_reference_vector(
    *,
    sensor: SensorType,
    band_names: list[str],
    wavelengths_nm: list[float],
    valid_band_mask: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, int]:
    """Return (reference_reflectance, active_band_mask, min_valid_bands) for sensor."""
    ref_cfg = load_science_config()["healthy_vegetation_reference"]
    n_bands = len(band_names)
    active = np.asarray(valid_band_mask, dtype=bool).copy()
    ref_vec = np.zeros((n_bands,), dtype=np.float32)

    if sensor == "sentinel2":
        s2_cfg = ref_cfg["sentinel2"]
        ref_map = {
            str(b): float(v)
            for b, v in zip(s2_cfg["bands"], s2_cfg["reflectance"], strict=True)
        }
        for idx, bname in enumerate(band_names):
            if bname in ref_map and active[idx]:
                ref_vec[idx] = np.float32(ref_map[bname])
            else:
                active[idx] = False
        return ref_vec, active, int(ref_cfg["min_valid_bands_sentinel2"])

    if sensor == "landsat":
        ls_cfg = ref_cfg["landsat"]
        ref_map = {
            str(b): float(v)
            for b, v in zip(ls_cfg["bands"], ls_cfg["reflectance"], strict=True)
        }
        for idx, bname in enumerate(band_names):
            if bname in ref_map and active[idx]:
                ref_vec[idx] = np.float32(ref_map[bname])
            else:
                active[idx] = False
        return ref_vec, active, int(ref_cfg["min_valid_bands_landsat"])

    emit_cfg = ref_cfg["emit_anchors"]
    anchor_wl = np.asarray(emit_cfg["wavelengths_nm"], dtype=np.float64)
    anchor_refl = np.asarray(emit_cfg["reflectance"], dtype=np.float64)
    wl = np.asarray(wavelengths_nm, dtype=np.float64)

    # Interpolate ONLY the reference curve onto the sensor's actual valid wavelengths.
    in_domain = (wl >= anchor_wl.min()) & (wl <= anchor_wl.max())
    active &= in_domain
    if active.any():
        ref_vec[active] = np.interp(wl[active], anchor_wl, anchor_refl).astype(np.float32)
    return ref_vec, active, int(ref_cfg["min_valid_bands_emit"])


def _compute_sam_python(
    cube_bip: np.ndarray,
    ref: np.ndarray,
    active: np.ndarray,
    *,
    min_valid_bands: int,
    eps: float,
) -> np.ndarray:
    h, w, _ = cube_bip.shape
    cube_f = np.asarray(cube_bip, dtype=np.float64)
    valid_3d = active[np.newaxis, np.newaxis, :] & np.isfinite(cube_f)
    overlap_counts = valid_3d.sum(axis=2)

    pix_clean = np.where(valid_3d, cube_f, 0.0)
    ref_clean = np.where(valid_3d, ref[np.newaxis, np.newaxis, :], 0.0)

    dot = (pix_clean * ref_clean).sum(axis=2)
    pix_norm = np.sqrt((pix_clean * pix_clean).sum(axis=2))
    ref_norm = np.sqrt((ref_clean * ref_clean).sum(axis=2))

    usable = (
        (overlap_counts >= min_valid_bands)
        & (pix_norm > eps)
        & (ref_norm > eps)
    )
    out = np.full((h, w), np.nan, dtype=np.float32)
    if usable.any():
        cos_theta = np.clip(dot[usable] / (pix_norm[usable] * ref_norm[usable]), -1.0, 1.0)
        out[usable] = np.arccos(cos_theta).astype(np.float32)
    return out


def compute_sam_angle(
    cube_bip: np.ndarray,
    reference_vector: np.ndarray,
    active_band_mask: np.ndarray,
    *,
    min_valid_bands: int = 4,
    eps: float = 1e-6,
    engine: Literal["auto", "rust", "python"] = "auto",
    max_threads: int = 4,
) -> np.ndarray:
    """Compute per-pixel spectral angle (radians) over mutually valid finite bands."""
    h, w, b = cube_bip.shape
    active = np.ascontiguousarray(active_band_mask, dtype=bool)
    ref = np.ascontiguousarray(reference_vector, dtype=np.float64)

    if ref.shape != (b,) or active.shape != (b,):
        raise ValueError("Reference vector and active_band_mask must match cube band dimension.")

    # Use native single-pass fused Rust kernel for non-trivial arrays when compiled;
    # fall back cleanly to NumPy for tiny 1x1 clicks or when Rust extension is absent.
    use_rust = (
        _rust_ext is not None
        and engine != "python"
        and (engine == "rust" or (h * w) >= 64)
    )
    if use_rust:
        cube_f32 = np.ascontiguousarray(cube_bip, dtype=np.float32)
        return _rust_ext.compute_sam_angle_f32(
            cube_f32,
            ref,
            active,
            min_valid_bands=min_valid_bands,
            eps=eps,
            max_threads=max_threads,
        )

    return _compute_sam_python(
        cube_bip,
        ref,
        active,
        min_valid_bands=min_valid_bands,
        eps=eps,
    )
