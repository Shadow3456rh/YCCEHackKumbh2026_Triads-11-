"""HTTP-independent spectral science engine operating on normalized cubes and pixels."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np

from app.schemas.cubes import RawPixelSpectrumResult
from app.schemas.scenes import SensorType
from app.science.config import load_science_config
from app.science.indices import (
    SpectralIndices,
    compute_emit_indices,
    compute_landsat_indices,
    compute_sentinel2_indices,
)
from app.science.masks import (
    ConfounderMaskResult,
    compute_confounder_masks,
    compute_valid_wavelength_mask,
    decode_reason_bitmask,
)
from app.science.sam import build_reference_vector, compute_sam_angle
from app.science.severity import SeverityResult, compute_naive_baseline, compute_severity
from app.storage.cube_store import NormalizedCubeHandle


@dataclass
class WindowScienceResult:
    """Full 2D scientific outputs for an analyzed normalized cube window."""

    config_version: str
    sensor: SensorType
    valid_band_mask: np.ndarray
    indices: SpectralIndices
    sam_angle: np.ndarray
    masks: ConfounderMaskResult
    severity: SeverityResult
    naive_baseline_flagged: np.ndarray


@dataclass
class PixelScienceResult:
    """Explainable single-pixel science result retaining raw calibrated spectrum."""

    config_version: str
    raw_spectrum: RawPixelSpectrumResult
    analysis_status: Literal["ok", "excluded", "unknown", "outside_coverage"]
    rejection_reasons: list[str]
    ndvi: float | None = None
    ndre: float | None = None
    ndmi: float | None = None
    ci_red_edge: float | None = None
    bsi: float | None = None
    sam_angle: float | None = None
    red_edge_slope: float | None = None
    severity_score: float | None = None
    severity_category: str | None = None
    contributing_factors: list[str] | None = None
    naive_baseline_flagged: bool | None = None


def _finite_or_none(val: float) -> float | None:
    return round(float(val), 6) if np.isfinite(val) else None


class SpectralScienceEngine:
    """Vectorized NumPy spectral stress and confounder rejection engine."""

    def __init__(self) -> None:
        self._cfg = load_science_config()

    @property
    def config_version(self) -> str:
        return str(self._cfg["config_version"])

    def analyze_array(
        self,
        *,
        cube_bip: np.ndarray,
        quality_class: np.ndarray,
        valid_data_mask: np.ndarray,
        sensor: SensorType,
        band_names: list[str],
        wavelengths_nm: list[float],
        good_wavelengths: list[bool],
        historical_max_ndvi: np.ndarray | None = None,
    ) -> WindowScienceResult:
        valid_band_mask = compute_valid_wavelength_mask(wavelengths_nm, good_wavelengths, sensor)

        if sensor == "sentinel2":
            indices = compute_sentinel2_indices(cube_bip, band_names)
        elif sensor == "landsat":
            indices = compute_landsat_indices(cube_bip, band_names)
        else:
            indices = compute_emit_indices(cube_bip, wavelengths_nm, valid_band_mask)

        ref_vec, active_sam_bands, min_sam_bands = build_reference_vector(
            sensor=sensor,
            band_names=band_names,
            wavelengths_nm=wavelengths_nm,
            valid_band_mask=valid_band_mask,
        )
        sam_angle = compute_sam_angle(
            cube_bip,
            ref_vec,
            active_sam_bands,
            min_valid_bands=min_sam_bands,
        )

        masks = compute_confounder_masks(
            cube_bip=cube_bip,
            quality_class=quality_class,
            valid_data_mask=valid_data_mask,
            sensor=sensor,
            band_names=band_names,
            wavelengths_nm=wavelengths_nm,
            valid_band_mask=valid_band_mask,
            indices=indices,
            sam_angle=sam_angle,
            historical_max_ndvi=historical_max_ndvi,
        )
        severity = compute_severity(
            indices=indices,
            sam_angle=sam_angle,
            mask_result=masks,
            use_rust=(sensor != "landsat"),
        )
        naive_flagged = compute_naive_baseline(
            cube_bip=cube_bip,
            valid_observation_mask=masks.valid_observation_mask,
            sensor=sensor,
            band_names=band_names,
            wavelengths_nm=wavelengths_nm,
            valid_band_mask=valid_band_mask,
        )

        return WindowScienceResult(
            config_version=self.config_version,
            sensor=sensor,
            valid_band_mask=valid_band_mask,
            indices=indices,
            sam_angle=sam_angle,
            masks=masks,
            severity=severity,
            naive_baseline_flagged=naive_flagged,
        )

    def analyze_window(
        self,
        handle: NormalizedCubeHandle,
        row_off: int,
        col_off: int,
        height: int,
        width: int,
        *,
        historical_max_ndvi: np.ndarray | None = None,
        max_memory_budget_mb: int = 512,
    ) -> WindowScienceResult:
        rfl_win, q_win = handle.read_window(
            row_off,
            col_off,
            height,
            width,
            max_memory_budget_mb=max_memory_budget_mb,
        )
        q_class = q_win[0]
        valid_data = q_win[1] if q_win.shape[0] > 1 else np.isfinite(rfl_win).any(axis=2)
        meta = handle.metadata
        return self.analyze_array(
            cube_bip=rfl_win,
            quality_class=q_class,
            valid_data_mask=valid_data,
            sensor=meta.sensor,
            band_names=meta.bands,
            wavelengths_nm=meta.wavelengths_nm,
            good_wavelengths=meta.good_wavelengths,
            historical_max_ndvi=historical_max_ndvi,
        )

    def analyze_pixel(
        self,
        handle: NormalizedCubeHandle,
        lon: float,
        lat: float,
        *,
        historical_max_ndvi: float | None = None,
    ) -> PixelScienceResult:
        raw = handle.read_raw_spectrum(lon, lat)
        if not raw.covered or raw.row is None or raw.col is None:
            return PixelScienceResult(
                config_version=self.config_version,
                raw_spectrum=raw,
                analysis_status="outside_coverage",
                rejection_reasons=[raw.reason or "OUTSIDE_SCENE_EXTENT"],
            )

        hist_arr = (
            np.array([[historical_max_ndvi]], dtype=np.float32)
            if historical_max_ndvi is not None
            else None
        )
        win_res = self.analyze_window(
            handle,
            raw.row,
            raw.col,
            1,
            1,
            historical_max_ndvi=hist_arr,
        )
        return self.pixel_result_from_window(win_res, raw)

    def pixel_result_from_window(
        self,
        win_res: WindowScienceResult,
        raw: RawPixelSpectrumResult,
    ) -> PixelScienceResult:
        """Convert a 1x1 WindowScienceResult + raw spectrum into PixelScienceResult."""
        bitmask_val = int(win_res.masks.bitmask[0, 0])
        reasons = decode_reason_bitmask(bitmask_val)
        cat_code = int(win_res.severity.category_code[0, 0])
        cat_names = {int(k): str(v) for k, v in self._cfg["severity"]["categories"].items()}
        cat_name = cat_names.get(cat_code, "unknown")

        if bitmask_val != 0:
            status: Literal["ok", "excluded", "unknown", "outside_coverage"] = "excluded"
        elif cat_code == 0:
            status = "unknown"
        else:
            status = "ok"

        factors: list[str] = []
        if status == "ok":
            if float(win_res.severity.ndvi_deficit[0, 0]) >= 0.4:
                factors.append("NDVI canopy vigor drop")
            if float(win_res.severity.ndre_deficit[0, 0]) >= 0.4:
                factors.append("Red-edge chlorophyll reduction (NDRE)")
            if float(win_res.severity.ndmi_deficit[0, 0]) >= 0.4:
                factors.append("Canopy water stress signal (NDMI)")
            if float(win_res.severity.sam_norm[0, 0]) >= 0.4:
                factors.append("Spectral angle divergence from healthy reference (SAM)")
            if not factors:
                factors.append("Consistent with healthy vegetation reference")

        return PixelScienceResult(
            config_version=self.config_version,
            raw_spectrum=raw,
            analysis_status=status,
            rejection_reasons=reasons,
            ndvi=_finite_or_none(win_res.indices.ndvi[0, 0]),
            ndre=_finite_or_none(win_res.indices.ndre[0, 0]),
            ndmi=_finite_or_none(win_res.indices.ndmi[0, 0]),
            ci_red_edge=_finite_or_none(win_res.indices.ci_red_edge[0, 0]),
            bsi=_finite_or_none(win_res.indices.bsi[0, 0]),
            sam_angle=_finite_or_none(win_res.sam_angle[0, 0]),
            red_edge_slope=(
                _finite_or_none(win_res.indices.red_edge_slope[0, 0])
                if win_res.indices.red_edge_slope is not None
                else None
            ),
            severity_score=_finite_or_none(win_res.severity.score[0, 0]),
            severity_category=cat_name,
            contributing_factors=factors,
            naive_baseline_flagged=bool(win_res.naive_baseline_flagged[0, 0]),
        )
