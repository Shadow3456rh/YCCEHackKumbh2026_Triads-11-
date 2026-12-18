"""Causal multi-date temporal analysis, historical references, and 0-100 severity scoring."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any

import numpy as np

from app.providers.base import ProviderError
from app.schemas.scenes import SensorType
from app.science.config import load_science_config
from app.science.engine import SpectralScienceEngine, WindowScienceResult
from app.science.masks import compute_valid_wavelength_mask, decode_reason_bitmask
from app.storage.cube_store import CubeStore


@dataclass
class TemporalObservation:
    """Single co-registered observation slice for multi-date same-sensor analysis."""

    scene_id: str
    sensor: SensorType
    acquired_at: datetime
    cube_bip: np.ndarray  # (height, width, n_bands) float32
    quality_class: np.ndarray  # (height, width) uint8
    valid_data_mask: np.ndarray  # (height, width) bool/uint8
    crs: str
    transform: tuple[float, float, float, float, float, float]
    width: int
    height: int
    band_names: list[str]
    wavelengths_nm: list[float]
    good_wavelengths: list[bool]


@dataclass
class PastReference:
    """Strictly causal (k < t) historical vegetation baseline per pixel."""

    ref_ndvi: np.ndarray
    ref_ndre: np.ndarray
    ref_ndmi: np.ndarray
    ref_sam: np.ndarray
    historical_max_ndvi: np.ndarray
    past_valid_count: np.ndarray
    insufficient_history: np.ndarray


@dataclass
class TemporalStepResult:
    """Computed temporal indices, deltas, persistence, and 0-100 severity at step t."""

    scene_id: str
    acquired_at: datetime
    science: WindowScienceResult
    reference: PastReference
    delta_ndvi: np.ndarray
    delta_ndre: np.ndarray
    delta_ndmi: np.ndarray
    delta_sam: np.ndarray
    persistence_count: np.ndarray
    possible_harvest_or_phenology: np.ndarray
    severity_0_100: np.ndarray
    severity_category: np.ndarray  # uint8: 0=unknown/insuff, 1=healthy..4=severe
    spectral_alert: np.ndarray  # bool
    valid_coverage_pct: float
    eligible_coverage_pct: float


@dataclass
class TemporalStackResult:
    """Full chronological temporal stack analysis across co-registered observations."""

    config_version: str
    sensor: SensorType
    crs: str
    transform: tuple[float, float, float, float, float, float]
    width: int
    height: int
    steps: list[TemporalStepResult]
    uncertainty_note: str


def _validate_coregistered(obs: list[TemporalObservation]) -> list[TemporalObservation]:
    if not obs:
        raise ProviderError(
            "At least one observation is required for temporal analysis.",
            error_code="EMPTY_TEMPORAL_STACK",
            retryable=False,
        )
    ref = obs[0]
    for item in obs[1:]:
        if item.sensor != ref.sensor:
            raise ProviderError(
                f"Cross-sensor temporal stack rejected ({item.sensor} vs {ref.sensor}). "
                "Compare same-sensor co-registered scenes by default.",
                error_code="CROSS_SENSOR_TEMPORAL_ERROR",
                retryable=False,
            )
        if item.crs != ref.crs or item.width != ref.width or item.height != ref.height:
            raise ProviderError(
                f"Scene '{item.scene_id}' grid ({item.crs}, {item.width}x{item.height}) "
                f"is not co-registered to '{ref.scene_id}' ({ref.crs}, {ref.width}x{ref.height}).",
                error_code="GRID_NOT_COREGISTERED",
                retryable=False,
            )
        if not np.allclose(item.transform, ref.transform, atol=1e-4):
            raise ProviderError(
                f"Scene '{item.scene_id}' affine transform differs from reference grid.",
                error_code="GRID_NOT_COREGISTERED",
                retryable=False,
            )
    return sorted(obs, key=lambda o: o.acquired_at)


def compute_past_reference(
    *,
    target_time: datetime,
    past_times: list[datetime],
    past_ndvi: list[np.ndarray],
    past_ndre: list[np.ndarray],
    past_ndmi: list[np.ndarray],
    past_sam: list[np.ndarray],
    past_eligible: list[np.ndarray],
    shape: tuple[int, int],
    min_past_obs: int,
    max_lookback_days: int,
) -> PastReference:
    """Derive causal reference statistics strictly from past valid observations (k < t)."""
    h, w = shape
    selected_indices = [
        idx
        for idx, dt in enumerate(past_times)
        if dt < target_time and (target_time - dt).total_seconds() <= max_lookback_days * 86400.0
    ]

    if not selected_indices:
        nan_grid = np.full((h, w), np.nan, dtype=np.float32)
        return PastReference(
            ref_ndvi=nan_grid.copy(),
            ref_ndre=nan_grid.copy(),
            ref_ndmi=nan_grid.copy(),
            ref_sam=nan_grid.copy(),
            historical_max_ndvi=nan_grid.copy(),
            past_valid_count=np.zeros((h, w), dtype=np.int32),
            insufficient_history=np.ones((h, w), dtype=bool),
        )

    elig_stack = np.stack([past_eligible[i] for i in selected_indices], axis=0)
    ndvi_stack = np.where(elig_stack, np.stack([past_ndvi[i] for i in selected_indices]), np.nan)
    ndre_stack = np.where(elig_stack, np.stack([past_ndre[i] for i in selected_indices]), np.nan)
    ndmi_stack = np.where(elig_stack, np.stack([past_ndmi[i] for i in selected_indices]), np.nan)
    sam_stack = np.where(elig_stack, np.stack([past_sam[i] for i in selected_indices]), np.nan)

    valid_counts = np.sum(elig_stack & np.isfinite(ndvi_stack), axis=0).astype(np.int32)
    insufficient = valid_counts < min_past_obs

    def _safe_nanmedian(stack: np.ndarray) -> np.ndarray:
        out = np.full((h, w), np.nan, dtype=np.float32)
        has_any = np.isfinite(stack).any(axis=0)
        if has_any.any():
            out[has_any] = np.nanmedian(stack[:, has_any], axis=0).astype(np.float32)
        return out

    hist_max = np.full((h, w), np.nan, dtype=np.float32)
    has_ndvi = np.isfinite(ndvi_stack).any(axis=0)
    if has_ndvi.any():
        hist_max[has_ndvi] = np.nanmax(ndvi_stack[:, has_ndvi], axis=0).astype(np.float32)

    return PastReference(
        ref_ndvi=_safe_nanmedian(ndvi_stack),
        ref_ndre=_safe_nanmedian(ndre_stack),
        ref_ndmi=_safe_nanmedian(ndmi_stack),
        ref_sam=_safe_nanmedian(sam_stack),
        historical_max_ndvi=hist_max,
        past_valid_count=valid_counts,
        insufficient_history=insufficient,
    )


def _norm_pos(arr: np.ndarray, scale: float) -> np.ndarray:
    out = np.full(arr.shape, np.nan, dtype=np.float32)
    fin = np.isfinite(arr)
    if fin.any():
        out[fin] = np.clip(arr[fin].astype(np.float64) / scale, 0.0, 1.0).astype(np.float32)
    return out


def analyze_temporal_stack(observations: list[TemporalObservation]) -> TemporalStackResult:
    """Run causal multi-date analysis, persistence, and 0-100 severity scoring."""
    sorted_obs = _validate_coregistered(observations)
    cfg = load_science_config()
    t_cfg = cfg["temporal"]
    sev_cfg = t_cfg["severity_0_100"]
    weights = sev_cfg["weights"]
    targets = sev_cfg["scale_targets"]
    thresholds = sev_cfg["thresholds"]

    min_past = int(t_cfg["min_past_valid_observations"])
    max_lookback = int(t_cfg["max_lookback_days"])
    harvest_ndvi_delta = float(t_cfg["harvest_drop_ndvi_delta"])
    harvest_bsi_min = float(t_cfg["harvest_bsi_min"])
    alert_min = float(t_cfg["spectral_alert_severity_min"])

    engine = SpectralScienceEngine()
    ref_obs = sorted_obs[0]
    h, w = ref_obs.height, ref_obs.width

    past_times: list[datetime] = []
    past_ndvi: list[np.ndarray] = []
    past_ndre: list[np.ndarray] = []
    past_ndmi: list[np.ndarray] = []
    past_sam: list[np.ndarray] = []
    past_eligible: list[np.ndarray] = []

    running_persistence = np.zeros((h, w), dtype=np.int32)
    steps: list[TemporalStepResult] = []

    for obs in sorted_obs:
        past_ref = compute_past_reference(
            target_time=obs.acquired_at,
            past_times=past_times,
            past_ndvi=past_ndvi,
            past_ndre=past_ndre,
            past_ndmi=past_ndmi,
            past_sam=past_sam,
            past_eligible=past_eligible,
            shape=(h, w),
            min_past_obs=min_past,
            max_lookback_days=max_lookback,
        )

        hist_for_mask = np.where(
            past_ref.past_valid_count >= 1,
            past_ref.historical_max_ndvi,
            np.nan,
        )
        sci = engine.analyze_array(
            cube_bip=obs.cube_bip,
            quality_class=obs.quality_class,
            valid_data_mask=obs.valid_data_mask,
            sensor=obs.sensor,
            band_names=obs.band_names,
            wavelengths_nm=obs.wavelengths_nm,
            good_wavelengths=obs.good_wavelengths,
            historical_max_ndvi=hist_for_mask,
        )

        delta_ndvi = (sci.indices.ndvi - past_ref.ref_ndvi).astype(np.float32)
        delta_ndre = (sci.indices.ndre - past_ref.ref_ndre).astype(np.float32)
        delta_ndmi = (sci.indices.ndmi - past_ref.ref_ndmi).astype(np.float32)
        delta_sam = (sci.sam_angle - past_ref.ref_sam).astype(np.float32)

        harvest_flag = (
            sci.masks.valid_observation_mask
            & np.isfinite(delta_ndvi)
            & np.isfinite(sci.indices.bsi)
            & (delta_ndvi <= harvest_ndvi_delta)
            & (sci.indices.bsi >= harvest_bsi_min)
        )

        # Drops relative to causal reference (positive means vegetation declined / SAM increased)
        ndre_drop = _norm_pos(-delta_ndre, float(targets["delta_ndre_max_drop"]))
        ndmi_drop = _norm_pos(-delta_ndmi, float(targets["delta_ndmi_max_drop"]))
        ndvi_drop = _norm_pos(-delta_ndvi, float(targets["delta_ndvi_max_drop"]))
        sam_rise = _norm_pos(delta_sam, float(targets["delta_sam_max_rise_rad"]))

        # Instantaneous provisional anomaly before persistence term
        inst_num = np.zeros((h, w), dtype=np.float64)
        inst_den = np.zeros((h, w), dtype=np.float64)
        for comp, wt_key in (
            (ndre_drop, "delta_ndre"),
            (ndmi_drop, "delta_ndmi"),
            (ndvi_drop, "delta_ndvi"),
            (sam_rise, "delta_sam"),
        ):
            wt = float(weights[wt_key])
            fin = np.isfinite(comp)
            inst_num[fin] += comp[fin].astype(np.float64) * wt
            inst_den[fin] += wt

        scorable = sci.masks.eligible_mask & (~past_ref.insufficient_history) & (inst_den > 0.4)
        inst_score = np.full((h, w), np.nan, dtype=np.float32)
        if scorable.any():
            inst_score[scorable] = (inst_num[scorable] / inst_den[scorable]) * 100.0

        # Persistence tracks consecutive valid stress observations; clouds preserve state
        is_valid_obs = sci.masks.valid_observation_mask
        stressed_now = scorable & (inst_score >= alert_min) & (~harvest_flag)
        cleared_now = scorable & (~stressed_now)
        reset_mask = cleared_now | (~sci.masks.eligible_mask & is_valid_obs)
        running_persistence = np.where(
            stressed_now,
            running_persistence + 1,
            np.where(reset_mask, 0, running_persistence),
        )

        pers_norm = np.clip(
            running_persistence.astype(np.float64) / float(targets["persistence_max_steps"]),
            0.0,
            1.0,
        ).astype(np.float32)

        wt_p = float(weights["persistence"])
        total_num = inst_num + pers_norm.astype(np.float64) * wt_p
        total_den = inst_den + wt_p
        severity_0_100 = np.full((h, w), np.nan, dtype=np.float32)
        if scorable.any():
            severity_0_100[scorable] = np.clip(
                (total_num[scorable] / total_den[scorable]) * 100.0,
                0.0,
                100.0,
            ).astype(np.float32)

        cat = np.zeros((h, w), dtype=np.uint8)
        cat[scorable & (severity_0_100 < float(thresholds["healthy_max"]))] = 1
        cat[
            scorable
            & (severity_0_100 >= float(thresholds["healthy_max"]))
            & (severity_0_100 < float(thresholds["mild_max"]))
        ] = 2
        cat[
            scorable
            & (severity_0_100 >= float(thresholds["mild_max"]))
            & (severity_0_100 < float(thresholds["moderate_max"]))
        ] = 3
        cat[scorable & (severity_0_100 >= float(thresholds["moderate_max"]))] = 4

        spectral_alert = scorable & (severity_0_100 >= alert_min) & (~harvest_flag)

        steps.append(
            TemporalStepResult(
                scene_id=obs.scene_id,
                acquired_at=obs.acquired_at,
                science=sci,
                reference=past_ref,
                delta_ndvi=delta_ndvi,
                delta_ndre=delta_ndre,
                delta_ndmi=delta_ndmi,
                delta_sam=delta_sam,
                persistence_count=running_persistence.copy(),
                possible_harvest_or_phenology=harvest_flag,
                severity_0_100=severity_0_100,
                severity_category=cat,
                spectral_alert=spectral_alert,
                valid_coverage_pct=sci.masks.valid_coverage_pct,
                eligible_coverage_pct=sci.masks.eligible_coverage_pct,
            )
        )

        # Append current observation AFTER step t completes (strictly causal)
        past_times.append(obs.acquired_at)
        past_ndvi.append(sci.indices.ndvi)
        past_ndre.append(sci.indices.ndre)
        past_ndmi.append(sci.indices.ndmi)
        past_sam.append(sci.sam_angle)
        past_eligible.append(sci.masks.eligible_mask)

    return TemporalStackResult(
        config_version=str(cfg["config_version"]),
        sensor=ref_obs.sensor,
        crs=ref_obs.crs,
        transform=ref_obs.transform,
        width=w,
        height=h,
        steps=steps,
        uncertainty_note=(
            "0-100 severity reflects weighted normalized declines vs causal past baseline; "
            "it is not a calibrated yield-loss probability."
        ),
    )


def load_temporal_observations_from_cubes(
    *,
    cube_store: CubeStore,
    sensor: SensorType,
    scene_ids: list[str],
    pipeline_version: str,
) -> list[TemporalObservation]:
    """Load co-registered normalized cubes from CubeStore into TemporalObservation objects."""
    observations: list[TemporalObservation] = []
    for sid in scene_ids:
        meta = cube_store.load_metadata(sensor, sid, pipeline_version)
        if meta is None:
            raise ProviderError(
                f"Normalized cube missing for '{sid}' (pipeline {pipeline_version}).",
                error_code="NORMALIZED_CUBE_MISSING",
                retryable=False,
            )
        handle = cube_store.open_handle(meta)
        rfl_win, q_win = handle.read_window(0, 0, meta.height, meta.width)
        valid_mask = (
            q_win[1].astype(bool)
            if q_win.shape[0] > 1
            else np.isfinite(rfl_win).any(axis=2)
        )
        observations.append(
            TemporalObservation(
                scene_id=meta.scene_id,
                sensor=meta.sensor,
                acquired_at=meta.acquired_at,
                cube_bip=rfl_win,
                quality_class=q_win[0],
                valid_data_mask=valid_mask,
                crs=meta.crs,
                transform=meta.transform,
                width=meta.width,
                height=meta.height,
                band_names=meta.bands,
                wavelengths_nm=meta.wavelengths_nm,
                good_wavelengths=meta.good_wavelengths,
            )
        )
    return observations


def extract_pixel_timeline(
    stack: TemporalStackResult,
    row: int,
    col: int,
) -> list[dict[str, Any]]:
    """Extract chronological pixel observations preserving missing/cloud intervals."""
    timeline: list[dict[str, Any]] = []
    for step in stack.steps:
        bitmask_val = int(step.science.masks.bitmask[row, col])
        sev_val = float(step.severity_0_100[row, col])
        ndvi_val = float(step.science.indices.ndvi[row, col])
        ndre_val = float(step.science.indices.ndre[row, col])
        ndmi_val = float(step.science.indices.ndmi[row, col])
        sam_val = float(step.science.sam_angle[row, col])
        valid_band_mask = compute_valid_wavelength_mask([], [], stack.sensor) if False else None
        del valid_band_mask

        timeline.append(
            {
                "scene_id": step.scene_id,
                "acquired_at": step.acquired_at.isoformat(),
                "valid_observation": bool(step.science.masks.valid_observation_mask[row, col]),
                "eligible": bool(step.science.masks.eligible_mask[row, col]),
                "insufficient_history": bool(step.reference.insufficient_history[row, col]),
                "past_valid_count": int(step.reference.past_valid_count[row, col]),
                "rejection_reasons": decode_reason_bitmask(bitmask_val),
                "possible_harvest_or_phenology": bool(step.possible_harvest_or_phenology[row, col]),
                "ndvi": round(ndvi_val, 6) if np.isfinite(ndvi_val) else None,
                "ndre": round(ndre_val, 6) if np.isfinite(ndre_val) else None,
                "ndmi": round(ndmi_val, 6) if np.isfinite(ndmi_val) else None,
                "sam_angle": round(sam_val, 6) if np.isfinite(sam_val) else None,
                "severity_0_100": round(sev_val, 2) if np.isfinite(sev_val) else None,
                "spectral_alert": bool(step.spectral_alert[row, col]),
            }
        )
    return timeline
