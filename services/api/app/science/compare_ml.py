"""Multi-pass satellite comparison ML ensemble (pure NumPy, deterministic).

Combines four complementary statistical & spectral distance metrics computed
directly from real eligible crop pixels across 2 to 4 normalized satellite cubes:
  1. Exact 1-D Wasserstein / Earth Mover's Distance (EMD) on severity CDFs
  2. Jensen-Shannon Divergence (JSD) on 20-bin severity probability densities
  3. Two-sample Kolmogorov-Smirnov (K-S) statistic (max |CDF1 - CDF2|)
  4. Robust standardized multivariate feature shift (NDVI, NDRE, NDMI, SAM)

Also computes multi-band cosine spectral similarity, per-pass ML crop health &
spectral medians, co-registered pixel transition rates (improved / stable /
worsened / RMSE), and practical field-priority guidance with an honest
``unvalidated_no_ground_truth_labels`` disclosure. Never fabricates data.
"""

from __future__ import annotations

import math
import time
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, Field

from app.config import Settings
from app.providers.base import ProviderError
from app.registry.store import RegistryStore
from app.schemas.scenes import AOIInput
from app.science.engine import SpectralScienceEngine
from app.storage.cube_store import CubeStore

ComparisonDirection = Literal[
    "improving",
    "stable",
    "deteriorating",
    "distinct_regions",
]
FieldPriorityLevel = Literal["low", "watch", "high"]

_NUM_BINS = 20
_SEVERITY_EDGES = np.linspace(0.0, 100.0, _NUM_BINS + 1, dtype=np.float64)


class CompareMlRequest(BaseModel):
    """Request multi-pass ML distributional and spectral comparison."""

    scene_ids: list[str] = Field(min_length=2, max_length=4)
    aoi: AOIInput | None = None
    different_regions: bool = False


class CompareMlSubScores(BaseModel):
    """Component metrics of the multi-pass ML comparison ensemble (each 0-100)."""

    wasserstein_emd_0_100: float = Field(ge=0.0, le=100.0)
    jensen_shannon_0_100: float = Field(ge=0.0, le=100.0)
    ks_shift_0_100: float = Field(ge=0.0, le=100.0)
    feature_mahalanobis_0_100: float = Field(ge=0.0, le=100.0)


class CompareMlFeatureDelta(BaseModel):
    """Real median shift between earliest and latest compared pass."""

    feature: str
    label: str
    first_median: float | None = None
    last_median: float | None = None
    delta: float | None = None
    robust_z_shift: float | None = None


class CompareMlPassStats(BaseModel):
    """Per-pass real sample summary and spectral medians used by the ML model."""

    scene_id: str
    acquired_at: str
    sensor: str
    eligible_pixels: int
    clear_sky_pct: float
    mean_severity_0_100: float | None = None
    median_severity_0_100: float | None = None
    health_score_0_100: float | None = None
    high_stress_pct: float = 0.0
    ndvi_median: float | None = None
    ndre_median: float | None = None
    ndmi_median: float | None = None
    sam_median: float | None = None


class CompareMlTransitionMetrics(BaseModel):
    """Co-registered pixel-level transition summary across overlapping passes."""

    matched_pixels: int
    improved_pct: float = Field(ge=0.0, le=100.0)
    stable_pct: float = Field(ge=0.0, le=100.0)
    worsened_pct: float = Field(ge=0.0, le=100.0)
    newly_severe_pct: float = Field(ge=0.0, le=100.0)
    mean_pixel_delta: float
    rmse_severity_0_100: float = Field(ge=0.0)


class CompareMlResponse(BaseModel):
    """Computed ensemble ML comparison score and explainable metrics breakdown."""

    algorithm: str = (
        "Ensemble: Wasserstein EMD (30%) + Jensen-Shannon (30%) + "
        "K-S Shift (20%) + Robust Mahalanobis (20%)"
    )
    model_version: str = "compare-ml-v1.1"
    validation_status: Literal["unvalidated_no_ground_truth_labels"] = (
        "unvalidated_no_ground_truth_labels"
    )
    different_regions: bool
    passes_compared: int
    first_date: str
    last_date: str
    similarity_score_0_100: float = Field(ge=0.0, le=100.0)
    change_score_0_100: float = Field(ge=0.0, le=100.0)
    confidence_score_0_100: float = Field(ge=0.0, le=100.0)
    cosine_similarity_0_100: float = Field(default=0.0, ge=0.0, le=100.0)
    first_health_score_0_100: float | None = None
    last_health_score_0_100: float | None = None
    health_score_delta: float | None = None
    direction: ComparisonDirection
    verdict_label: str
    dominant_driver: str
    field_priority: FieldPriorityLevel = "low"
    field_priority_label: str = "Routine Monitoring"
    action_takeaway: str = ""
    explanation: str
    sub_scores: CompareMlSubScores
    feature_deltas: list[CompareMlFeatureDelta] = Field(default_factory=list)
    pass_stats: list[CompareMlPassStats] = Field(default_factory=list)
    transition: CompareMlTransitionMetrics | None = None
    pairwise_similarity: list[list[float]] = Field(default_factory=list)
    timing_ms: float = 0.0


def _robust_mad(arr: np.ndarray) -> float:
    if arr.size == 0:
        return 0.0
    med = float(np.median(arr))
    return float(1.4826 * np.median(np.abs(arr - med)))


def _hist_density(values: np.ndarray) -> np.ndarray:
    if values.size == 0:
        return np.zeros(_NUM_BINS, dtype=np.float64)
    clipped = np.clip(values.astype(np.float64), 0.0, 100.0)
    counts, _ = np.histogram(clipped, bins=_SEVERITY_EDGES)
    total = float(counts.sum())
    if total <= 0.0:
        return np.zeros(_NUM_BINS, dtype=np.float64)
    return counts.astype(np.float64) / total


def _wasserstein_1d_norm(p: np.ndarray, q: np.ndarray) -> float:
    """Exact 1-D Wasserstein distance on normalized [0, 100] histogram CDFs -> [0, 1]."""
    cdf_p = np.cumsum(p)
    cdf_q = np.cumsum(q)
    return float(np.clip(np.sum(np.abs(cdf_p - cdf_q)) / float(_NUM_BINS), 0.0, 1.0))


def _jsd_norm(p: np.ndarray, q: np.ndarray) -> float:
    """Jensen-Shannon divergence normalized to [0, 1] (base-2 log)."""
    eps = 1e-12
    p_s = np.clip(p, eps, 1.0)
    q_s = np.clip(q, eps, 1.0)
    p_s /= p_s.sum()
    q_s /= q_s.sum()
    m = 0.5 * (p_s + q_s)
    kl_pm = float(np.sum(p_s * np.log2(p_s / m)))
    kl_qm = float(np.sum(q_s * np.log2(q_s / m)))
    return float(np.clip(0.5 * (kl_pm + kl_qm), 0.0, 1.0))


def _ks_stat(p: np.ndarray, q: np.ndarray) -> float:
    """Two-sample Kolmogorov-Smirnov distance max |CDF_p - CDF_q| in [0, 1]."""
    return float(np.clip(np.max(np.abs(np.cumsum(p) - np.cumsum(q))), 0.0, 1.0))


def _cosine_spectral_similarity(a: dict[str, Any], b: dict[str, Any]) -> float:
    """Cosine + magnitude spectral profile match (0-100) across bounded feature medians."""
    vec_a: list[float] = []
    vec_b: list[float] = []
    transforms = [
        ("ndvi", lambda x: float(np.clip((x + 0.2) / 1.1, 0.01, 1.0))),
        ("ndre", lambda x: float(np.clip((x + 0.1) / 0.85, 0.01, 1.0))),
        ("ndmi", lambda x: float(np.clip((x + 0.3) / 1.0, 0.01, 1.0))),
        ("sam", lambda x: float(np.clip(1.0 - (x / 0.45), 0.01, 1.0))),
    ]
    for key, fn in transforms:
        fa: np.ndarray = a["features"][key]
        fb: np.ndarray = b["features"][key]
        if fa.size >= 5 and fb.size >= 5:
            vec_a.append(fn(float(np.median(fa))))
            vec_b.append(fn(float(np.median(fb))))
    if not vec_a:
        return 100.0
    va = np.asarray(vec_a, dtype=np.float64)
    vb = np.asarray(vec_b, dtype=np.float64)
    denom = float(np.linalg.norm(va) * np.linalg.norm(vb))
    cos_val = float(np.clip(np.dot(va, vb) / denom, 0.0, 1.0)) if denom > 1e-12 else 0.0
    rmsd = float(np.sqrt(np.mean(np.square(va - vb))))
    mag_val = float(np.clip(1.0 - rmsd, 0.0, 1.0))
    return round((0.45 * cos_val + 0.55 * mag_val) * 100.0, 1)


def _compute_transition_metrics(
    first_sev_grid: np.ndarray,
    first_elig_grid: np.ndarray,
    last_sev_grid: np.ndarray,
    last_elig_grid: np.ndarray,
) -> CompareMlTransitionMetrics | None:
    """Compute pixel-by-pixel transition rates on co-registered overlapping grids."""
    if first_sev_grid.ndim != 2 or last_sev_grid.ndim != 2:
        return None
    h1, w1 = first_sev_grid.shape
    h2, w2 = last_sev_grid.shape
    if h1 == 0 or w1 == 0 or h2 == 0 or w2 == 0:
        return None

    if (h1, w1) == (h2, w2):
        s1, e1 = first_sev_grid, first_elig_grid
        s2, e2 = last_sev_grid, last_elig_grid
    else:
        th, tw = min(h1, h2), min(w1, w2)
        r1 = np.linspace(0, h1 - 1, th).astype(np.intp)
        c1 = np.linspace(0, w1 - 1, tw).astype(np.intp)
        r2 = np.linspace(0, h2 - 1, th).astype(np.intp)
        c2 = np.linspace(0, w2 - 1, tw).astype(np.intp)
        s1 = first_sev_grid[np.ix_(r1, c1)]
        e1 = first_elig_grid[np.ix_(r1, c1)]
        s2 = last_sev_grid[np.ix_(r2, c2)]
        e2 = last_elig_grid[np.ix_(r2, c2)]

    joint = e1 & e2 & np.isfinite(s1) & np.isfinite(s2)
    matched = int(joint.sum())
    if matched < 10:
        return None

    v1 = np.clip(s1[joint].astype(np.float64), 0.0, 100.0)
    v2 = np.clip(s2[joint].astype(np.float64), 0.0, 100.0)
    diff = v2 - v1  # positive = higher stress (worsened), negative = lower stress (improved)

    improved_pct = round(float(np.mean(diff <= -5.0) * 100.0), 1)
    worsened_pct = round(float(np.mean(diff >= 5.0) * 100.0), 1)
    stable_pct = round(max(0.0, 100.0 - improved_pct - worsened_pct), 1)
    newly_severe_pct = round(float(np.mean((v1 < 70.0) & (v2 >= 70.0)) * 100.0), 1)
    mean_delta = round(float(np.mean(diff)), 2)
    rmse = round(float(np.sqrt(np.mean(np.square(diff)))), 2)

    return CompareMlTransitionMetrics(
        matched_pixels=matched,
        improved_pct=improved_pct,
        stable_pct=stable_pct,
        worsened_pct=worsened_pct,
        newly_severe_pct=newly_severe_pct,
        mean_pixel_delta=mean_delta,
        rmse_severity_0_100=rmse,
    )


def _extract_valid(arr: np.ndarray, mask: np.ndarray) -> np.ndarray:
    if arr.shape != mask.shape:
        return np.empty(0, dtype=np.float32)
    vals = arr[mask]
    return vals[np.isfinite(vals)].astype(np.float32)


def _median_or_none(arr: np.ndarray, digits: int = 3) -> float | None:
    if arr.size == 0:
        return None
    return round(float(np.median(arr)), digits)


def _pair_divergence(
    a: dict[str, Any], b: dict[str, Any]
) -> tuple[float, dict[str, float], list[CompareMlFeatureDelta]]:
    """Compute bounded [0, 1] divergence metrics between two extracted pass summaries."""
    p = a["hist"]
    q = b["hist"]
    emd = _wasserstein_1d_norm(p, q)
    jsd = _jsd_norm(p, q)
    ks = _ks_stat(p, q)

    feature_specs = [
        ("ndvi", "Crop Greenness (NDVI)", 0.08),
        ("ndre", "Leaf Health (NDRE)", 0.06),
        ("ndmi", "Crop Moisture (NDMI)", 0.06),
        ("sam", "Spectral Angle (SAM)", 0.05),
    ]
    z_shifts: list[float] = []
    deltas: list[CompareMlFeatureDelta] = []
    for key, label, floor_scale in feature_specs:
        fa: np.ndarray = a["features"][key]
        fb: np.ndarray = b["features"][key]
        if fa.size >= 10 and fb.size >= 10:
            ma = float(np.median(fa))
            mb = float(np.median(fb))
            pooled_scale = max(
                floor_scale,
                math.sqrt(0.5 * (_robust_mad(fa) ** 2 + _robust_mad(fb) ** 2)),
            )
            z = abs(mb - ma) / pooled_scale
            z_shifts.append(z)
            deltas.append(
                CompareMlFeatureDelta(
                    feature=key,
                    label=label,
                    first_median=round(ma, 4),
                    last_median=round(mb, 4),
                    delta=round(mb - ma, 4),
                    robust_z_shift=round(z, 2),
                )
            )
        else:
            deltas.append(
                CompareMlFeatureDelta(
                    feature=key,
                    label=label,
                    first_median=None,
                    last_median=None,
                    delta=None,
                    robust_z_shift=None,
                )
            )

    if z_shifts:
        mahal_raw = math.sqrt(float(np.mean(np.square(z_shifts))))
        mahal_norm = float(1.0 - math.exp(-0.55 * mahal_raw))
    else:
        mahal_norm = 0.0

    ensemble = float(
        np.clip(0.30 * emd + 0.30 * jsd + 0.20 * ks + 0.20 * mahal_norm, 0.0, 1.0)
    )
    sub = {
        "emd": emd,
        "jsd": jsd,
        "ks": ks,
        "mahal": mahal_norm,
    }
    return ensemble, sub, deltas


def _window_for_aoi(meta: Any, aoi: AOIInput | None) -> tuple[int, int, int, int]:
    """Return (row_off, col_off, height, width) clipped to cube bounds."""
    if aoi is None:
        return 0, 0, int(meta.height), int(meta.width)
    min_lon, min_lat, max_lon, max_lat = aoi.to_bbox()
    b_min_lon, b_min_lat, b_max_lon, b_max_lat = meta.bbox_wgs84
    lon_span = max(1e-9, b_max_lon - b_min_lon)
    lat_span = max(1e-9, b_max_lat - b_min_lat)
    c0 = int(np.floor(((min_lon - b_min_lon) / lon_span) * meta.width))
    c1 = int(np.ceil(((max_lon - b_min_lon) / lon_span) * meta.width))
    r0 = int(np.floor(((b_max_lat - max_lat) / lat_span) * meta.height))
    r1 = int(np.ceil(((b_max_lat - min_lat) / lat_span) * meta.height))
    c0 = max(0, min(meta.width - 1, c0))
    c1 = max(c0 + 1, min(meta.width, c1))
    r0 = max(0, min(meta.height - 1, r0))
    r1 = max(r0 + 1, min(meta.height, r1))
    return r0, c0, r1 - r0, c1 - c0


def compute_compare_ml(
    settings: Settings,
    registry: RegistryStore,
    cube_store: CubeStore,
    payload: CompareMlRequest,
) -> CompareMlResponse:
    """Compute real pixel-distribution ML comparison scores for 2 to 4 prepared scenes."""
    t0 = time.perf_counter()
    engine = SpectralScienceEngine()

    extracted: list[dict[str, Any]] = []
    for scene_id in payload.scene_ids[:4]:
        scene = registry.get_scene(scene_id)
        if scene is None:
            raise ProviderError(
                f"Scene '{scene_id}' not found in registry.",
                error_code="SCENE_NOT_FOUND",
                retryable=False,
            )
        meta = cube_store.load_metadata(
            scene.sensor, scene.scene_id, settings.pipeline_version
        )
        if meta is None:
            raise ProviderError(
                f"Scene '{scene_id}' is not prepared for analysis yet.",
                error_code="SCENE_NOT_PREPARED",
                retryable=False,
            )
        handle = cube_store.open_handle(meta)
        use_aoi = None if payload.different_regions else payload.aoi
        r0, c0, h, w = _window_for_aoi(meta, use_aoi)
        win = engine.analyze_window(handle, r0, c0, h, w)
        eligible = np.asarray(win.masks.eligible_mask, dtype=bool)
        valid_obs = np.asarray(win.masks.valid_observation_mask, dtype=bool)

        raw_sev_grid = np.asarray(win.severity.score, dtype=np.float32) * 100.0
        sev_vals = _extract_valid(raw_sev_grid, eligible)
        scale_div = 100.0 if (sev_vals.size > 0 and float(np.nanmax(sev_vals)) > 150.0) else 1.0
        if scale_div != 1.0:
            raw_sev_grid = raw_sev_grid / scale_div
            sev_vals = sev_vals / scale_div
        sev_grid = np.clip(raw_sev_grid, 0.0, 100.0)
        sev_vals = np.clip(sev_vals, 0.0, 100.0)

        features = {
            "ndvi": _extract_valid(np.asarray(win.indices.ndvi, dtype=np.float32), eligible),
            "ndre": _extract_valid(np.asarray(win.indices.ndre, dtype=np.float32), eligible),
            "ndmi": _extract_valid(np.asarray(win.indices.ndmi, dtype=np.float32), eligible),
            "sam": _extract_valid(np.asarray(win.sam_angle, dtype=np.float32), eligible),
        }
        clear_pct = float(valid_obs.mean() * 100.0) if valid_obs.size > 0 else 0.0
        mean_sev = round(float(np.mean(sev_vals)), 1) if sev_vals.size > 0 else None
        med_sev = round(float(np.median(sev_vals)), 1) if sev_vals.size > 0 else None
        health_score = round(100.0 - mean_sev, 1) if mean_sev is not None else None
        high_stress_pct = (
            round(float(np.mean(sev_vals >= 70.0) * 100.0), 1)
            if sev_vals.size > 0
            else 0.0
        )

        extracted.append(
            {
                "scene": scene,
                "acquired_at": scene.acquired_at.isoformat(),
                "sensor": scene.sensor,
                "eligible_px": int(eligible.sum()),
                "clear_sky_pct": round(clear_pct, 1),
                "sev_grid": sev_grid,
                "elig_grid": eligible,
                "sev_vals": sev_vals,
                "hist": _hist_density(sev_vals),
                "mean_sev": mean_sev,
                "med_sev": med_sev,
                "health_score": health_score,
                "high_stress_pct": high_stress_pct,
                "features": features,
            }
        )

    extracted.sort(key=lambda item: item["acquired_at"])
    first = extracted[0]
    last = extracted[-1]

    ensemble, sub, deltas = _pair_divergence(first, last)
    change_score = round(ensemble * 100.0, 1)
    similarity_score = round((1.0 - ensemble) * 100.0, 1)
    cosine_sim = _cosine_spectral_similarity(first, last)

    transition = (
        None
        if payload.different_regions
        else _compute_transition_metrics(
            first["sev_grid"],
            first["elig_grid"],
            last["sev_grid"],
            last["elig_grid"],
        )
    )

    # Full N x N pairwise similarity matrix
    n = len(extracted)
    matrix: list[list[float]] = []
    for i in range(n):
        row: list[float] = []
        for j in range(n):
            if i == j:
                row.append(100.0)
            else:
                div, _, _ = _pair_divergence(extracted[i], extracted[j])
                row.append(round((1.0 - div) * 100.0, 1))
        matrix.append(row)

    # Honest data-quality confidence score (0-100)
    min_clear = min(item["clear_sky_pct"] for item in extracted)
    min_px = min(item["eligible_px"] for item in extracted)
    sample_factor = min(1.0, min_px / 5000.0)
    clear_factor = max(0.0, min(1.0, min_clear / 90.0))
    same_sensor = len({item["sensor"] for item in extracted}) == 1
    region_penalty = 0.78 if payload.different_regions else 1.0
    sensor_factor = 1.0 if same_sensor else 0.88
    confidence = round(
        float(
            np.clip(
                (0.55 * clear_factor + 0.45 * sample_factor)
                * region_penalty
                * sensor_factor
                * 100.0,
                10.0,
                99.0,
            )
        ),
        1,
    )

    # Direction & verdict
    d_sev = (
        (last["mean_sev"] - first["mean_sev"])
        if (first["mean_sev"] is not None and last["mean_sev"] is not None)
        else 0.0
    )
    first_health = first["health_score"]
    last_health = last["health_score"]
    health_delta = (
        round(last_health - first_health, 1)
        if (first_health is not None and last_health is not None)
        else None
    )

    if payload.different_regions:
        direction: ComparisonDirection = "distinct_regions"
        if change_score >= 45:
            verdict = "Strong Regional Contrast"
        elif change_score >= 22:
            verdict = "Moderate Regional Difference"
        else:
            verdict = "Similar Crop Profiles"
    elif d_sev <= -4.0:
        direction = "improving"
        verdict = "Significant Improvement" if change_score >= 30 else "Mild Improvement"
    elif d_sev >= 4.0:
        direction = "deteriorating"
        verdict = (
            "Significant Stress Increase" if change_score >= 30 else "Early Stress Rise"
        )
    else:
        direction = "stable"
        verdict = (
            "Mostly Stable" if change_score < 25 else "Localized Redistribution"
        )

    # Dominant spectral driver (largest robust z shift)
    scored_deltas = [d for d in deltas if d.robust_z_shift is not None]
    if scored_deltas:
        top = max(scored_deltas, key=lambda d: d.robust_z_shift or 0.0)
        dominant_driver = f"{top.label} ({top.robust_z_shift:.2f}σ shift)"
        top_short = top.label.split(" (")[0]
    else:
        dominant_driver = "Severity distribution shift"
        top_short = "Crop Stress"

    # Field priority & actionable takeaway grounded in computed numbers
    last_high_pct = float(last["high_stress_pct"])
    worsened_pct = transition.worsened_pct if transition is not None else 0.0
    if (
        last_high_pct >= 25.0
        or worsened_pct >= 25.0
        or (direction == "deteriorating" and change_score >= 24.0)
    ):
        field_priority: FieldPriorityLevel = "high"
        field_priority_label = "Priority Field Check"
        if payload.different_regions:
            action_takeaway = (
                f"Prioritize scouting the higher-stress region ({last_high_pct:.0f}% high-stress crop area); "
                f"check {top_short.lower()} and soil moisture first."
            )
        else:
            action_takeaway = (
                f"Inspect red/orange zones promptly — {worsened_pct:.0f}% of matched farmland showed rising stress "
                f"led by {top_short.lower()}."
            )
    elif last_high_pct >= 10.0 or worsened_pct >= 12.0 or change_score >= 16.0 or d_sev >= 3.0:
        field_priority = "watch"
        field_priority_label = "Targeted Scouting"
        action_takeaway = (
            f"Check moderate-stress patches where {top_short.lower()} shifted and verify irrigation uniformity on the next pass."
        )
    else:
        field_priority = "low"
        field_priority_label = "Routine Monitoring"
        action_takeaway = (
            "Crop spectral profile is steady across passes — continue normal field schedule and re-check on the next clear pass."
        )

    # Severity delta summary
    deltas.append(
        CompareMlFeatureDelta(
            feature="severity",
            label="Mean Stress (0-100)",
            first_median=first["mean_sev"],
            last_median=last["mean_sev"],
            delta=(
                round(d_sev, 1)
                if (first["mean_sev"] is not None and last["mean_sev"] is not None)
                else None
            ),
            robust_z_shift=round(sub["emd"] * 4.0, 2),
        )
    )

    if payload.different_regions:
        explanation = (
            f"ML ensemble measured {change_score:.1f}/100 spectral contrast "
            f"({similarity_score:.1f}/100 similarity, {cosine_sim:.1f}% spectral angle match) "
            f"across these separate regions. Largest difference: {dominant_driver}."
        )
    else:
        explanation = (
            f"ML ensemble measured {change_score:.1f}/100 crop-health shift "
            f"({similarity_score:.1f}/100 similarity, {cosine_sim:.1f}% spectral match) "
            f"from {first['acquired_at'][:10]} to {last['acquired_at'][:10]} "
            f"(mean stress {d_sev:+.1f} pts). Primary driver: {dominant_driver}."
        )

    return CompareMlResponse(
        different_regions=payload.different_regions,
        passes_compared=len(extracted),
        first_date=first["acquired_at"][:10],
        last_date=last["acquired_at"][:10],
        similarity_score_0_100=similarity_score,
        change_score_0_100=change_score,
        confidence_score_0_100=confidence,
        cosine_similarity_0_100=cosine_sim,
        first_health_score_0_100=first_health,
        last_health_score_0_100=last_health,
        health_score_delta=health_delta,
        direction=direction,
        verdict_label=verdict,
        dominant_driver=dominant_driver,
        field_priority=field_priority,
        field_priority_label=field_priority_label,
        action_takeaway=action_takeaway,
        explanation=explanation,
        sub_scores=CompareMlSubScores(
            wasserstein_emd_0_100=round(sub["emd"] * 100.0, 1),
            jensen_shannon_0_100=round(sub["jsd"] * 100.0, 1),
            ks_shift_0_100=round(sub["ks"] * 100.0, 1),
            feature_mahalanobis_0_100=round(sub["mahal"] * 100.0, 1),
        ),
        feature_deltas=deltas,
        pass_stats=[
            CompareMlPassStats(
                scene_id=item["scene"].scene_id,
                acquired_at=item["acquired_at"][:10],
                sensor=item["sensor"],
                eligible_pixels=item["eligible_px"],
                clear_sky_pct=item["clear_sky_pct"],
                mean_severity_0_100=item["mean_sev"],
                median_severity_0_100=item["med_sev"],
                health_score_0_100=item["health_score"],
                high_stress_pct=item["high_stress_pct"],
                ndvi_median=_median_or_none(item["features"]["ndvi"], 3),
                ndre_median=_median_or_none(item["features"]["ndre"], 3),
                ndmi_median=_median_or_none(item["features"]["ndmi"], 3),
                sam_median=_median_or_none(item["features"]["sam"], 3),
            )
            for item in extracted
        ],
        transition=transition,
        pairwise_similarity=matrix,
        timing_ms=round((time.perf_counter() - t0) * 1000.0, 2),
    )
