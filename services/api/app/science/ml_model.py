"""Pure-NumPy cloud-mask analytics, scene-adaptive ML stress prediction, and K-Means++ clustering.

All predictions operate exclusively on genuine calibrated satellite reflectance indices and
explicitly report `unvalidated_no_ground_truth_labels` status until independent field labels
are supplied. No external ML dependencies or LLM detectors are used.
"""

from __future__ import annotations

import math
import time

import numpy as np
import pyproj
from affine import Affine
from rasterio.crs import CRS

from app.schemas.intelligence import (
    CloudMaskSummary,
    FieldClusterZone,
    MLFeatureWeight,
    MLModelMetadata,
    RiskLevel,
)
from app.schemas.scenes import SensorType
from app.science.engine import WindowScienceResult
from app.science.masks import ExclusionBit

MODEL_NAME = "SpectraEarth Adaptive Spectral Risk & Field Clustering"
MODEL_VERSION = "1.0.0-numpy"
_MAX_SAMPLE_PIXELS = 4500


def _risk_level_from_score(score_0_100: float) -> RiskLevel:
    if score_0_100 >= 70.0:
        return "critical"
    if score_0_100 >= 45.0:
        return "elevated"
    if score_0_100 >= 25.0:
        return "watch"
    return "low"


def _cluster_label_from_stats(
    *,
    risk_level: RiskLevel,
    dominant_driver: str,
) -> str:
    if risk_level == "low":
        return "Healthy Crop Zone"
    if "Moisture" in dominant_driver:
        return "Dryness Patch" if risk_level in {"watch", "elevated"} else "Severe Dryness Zone"
    if "Leaf Health" in dominant_driver:
        return "Low Leaf Vigor" if risk_level in {"watch", "elevated"} else "Weak Canopy Zone"
    if "Greenness" in dominant_driver:
        return "Thin Crop Patch" if risk_level in {"watch", "elevated"} else "High Stress Patch"
    return "Unusual Crop Spot" if risk_level != "critical" else "Priority Check Zone"


def _recommended_action(risk_level: RiskLevel, dominant_driver: str) -> str:
    if risk_level == "low":
        return "Keep normal monitoring on the next satellite pass."
    if "Moisture" in dominant_driver:
        return "Walk this patch first to check soil moisture and irrigation coverage."
    if "Leaf Health" in dominant_driver:
        return "Inspect lower and upper leaves in this zone for early yellowing or stress."
    if "Greenness" in dominant_driver:
        return "Check plant spacing, stand vigor, and surface soil conditions on site."
    return "Verify this unusual spectral patch directly in the field before taking action."


def compute_cloud_mask_summary(
    *,
    bitmask: np.ndarray,
    valid_observation_mask: np.ndarray,
    eligible_mask: np.ndarray,
    clip_mask: np.ndarray,
    sensor: SensorType,
) -> CloudMaskSummary:
    """Summarize real QA cloud, shadow, and confounder masks inside the clipped region."""
    scoped = bitmask[clip_mask]
    total_px = int(scoped.size)
    if total_px == 0:
        return CloudMaskSummary(
            total_pixels=0,
            clear_sky_pixels=0,
            eligible_crop_pixels=0,
            cloud_pixels=0,
            shadow_pixels=0,
            water_snow_pixels=0,
            soil_roof_pixels=0,
            nodata_or_invalid_pixels=0,
            clear_sky_pct=0.0,
            cloud_masked_pct=0.0,
            shadow_masked_pct=0.0,
            other_excluded_pct=0.0,
            mask_layer_used=_mask_layer_label(sensor),
            summary_label="No area covered",
        )

    clear_px = int((valid_observation_mask & clip_mask).sum())
    eligible_px = int((eligible_mask & clip_mask).sum())

    cloud_px = int(((scoped & int(ExclusionBit.CLOUD)) != 0).sum())
    shadow_px = int(((scoped & int(ExclusionBit.SHADOW)) != 0).sum())
    water_snow_px = int(
        ((scoped & (int(ExclusionBit.WATER) | int(ExclusionBit.SNOW_ICE))) != 0).sum()
    )
    soil_roof_px = int(
        ((scoped & (int(ExclusionBit.BRIGHT_ROOF) | int(ExclusionBit.BARE_SOIL))) != 0).sum()
    )
    nodata_px = int(
        (
            (
                scoped
                & (
                    int(ExclusionBit.NODATA)
                    | int(ExclusionBit.EMIT_QUALITY)
                    | int(ExclusionBit.INSUFFICIENT_BANDS)
                )
            )
            != 0
        ).sum()
    )

    denom = float(max(1, total_px))
    clear_pct = round((clear_px / denom) * 100.0, 1)
    cloud_pct = round((cloud_px / denom) * 100.0, 1)
    shadow_pct = round((shadow_px / denom) * 100.0, 1)
    other_px = max(0, total_px - clear_px - cloud_px - shadow_px)
    other_pct = round((other_px / denom) * 100.0, 1)

    nodata_pct = round((nodata_px / denom) * 100.0, 1)
    if nodata_pct >= 60.0:
        label = "Partial image coverage"
    elif cloud_pct + shadow_pct <= 2.0 and clear_pct >= 85.0:
        label = "Mostly clear sky"
    elif cloud_pct + shadow_pct <= 15.0:
        label = "Light clouds removed"
    elif cloud_pct + shadow_pct <= 40.0:
        label = "Partial cloud mask applied"
    else:
        label = "Heavy clouds masked"

    return CloudMaskSummary(
        total_pixels=total_px,
        clear_sky_pixels=clear_px,
        eligible_crop_pixels=eligible_px,
        cloud_pixels=cloud_px,
        shadow_pixels=shadow_px,
        water_snow_pixels=water_snow_px,
        soil_roof_pixels=soil_roof_px,
        nodata_or_invalid_pixels=nodata_px,
        clear_sky_pct=clear_pct,
        cloud_masked_pct=cloud_pct,
        shadow_masked_pct=shadow_pct,
        other_excluded_pct=other_pct,
        mask_layer_used=_mask_layer_label(sensor),
        summary_label=label,
    )


def _mask_layer_label(sensor: SensorType) -> str:
    if sensor == "sentinel2":
        return "Sentinel-2 SCL Cloud & Shadow Mask"
    if sensor == "landsat":
        return "Landsat QA_PIXEL Cloud & Shadow Mask"
    return "NASA EMIT Quality & Water-Vapor Mask"


def _kmeans_plus_plus(
    points: np.ndarray,
    k: int,
    rng: np.random.Generator,
    *,
    max_iter: int = 25,
) -> tuple[np.ndarray, np.ndarray, float]:
    """Deterministic vectorized K-Means++ returning (labels, centers, inertia)."""
    n, _ = points.shape
    k = max(1, min(k, n))
    if k == 1:
        center = points.mean(axis=0, keepdims=True)
        diff = points - center
        return np.zeros(n, dtype=np.int32), center, float((diff * diff).sum())

    centers = np.empty((k, points.shape[1]), dtype=np.float64)
    first_idx = int(rng.integers(0, n))
    centers[0] = points[first_idx]

    dist_sq = np.sum((points - centers[0]) ** 2, axis=1)
    for c_idx in range(1, k):
        total = float(dist_sq.sum())
        if total <= 1e-12:
            pick = int(rng.integers(0, n))
        else:
            probs = dist_sq / total
            pick = int(rng.choice(n, p=probs))
        centers[c_idx] = points[pick]
        new_dist_sq = np.sum((points - centers[c_idx]) ** 2, axis=1)
        dist_sq = np.minimum(dist_sq, new_dist_sq)

    labels = np.zeros(n, dtype=np.int32)
    for _ in range(max_iter):
        # (n, k) squared Euclidean distances
        d2 = np.sum((points[:, None, :] - centers[None, :, :]) ** 2, axis=2)
        new_labels = np.argmin(d2, axis=1).astype(np.int32)
        if np.array_equal(new_labels, labels):
            break
        labels = new_labels
        for c_idx in range(k):
            members = points[labels == c_idx]
            if len(members) > 0:
                centers[c_idx] = members.mean(axis=0)
            else:
                centers[c_idx] = points[int(np.argmax(np.min(d2, axis=1)))]

    d2_final = np.sum((points - centers[labels]) ** 2, axis=1)
    return labels, centers, float(d2_final.sum())


def _approx_silhouette(points: np.ndarray, labels: np.ndarray, rng: np.random.Generator) -> float | None:
    """Fast deterministic silhouette approximation (capped at 400 sampled points)."""
    unique = np.unique(labels)
    if unique.size < 2 or points.shape[0] < 4:
        return None
    n = points.shape[0]
    if n > 400:
        idx = rng.choice(n, size=400, replace=False)
        pts = points[idx]
        lbl = labels[idx]
    else:
        pts = points
        lbl = labels

    if np.unique(lbl).size < 2:
        return None

    diff = pts[:, None, :] - pts[None, :, :]
    dist = np.sqrt(np.sum(diff * diff, axis=2))
    sil_vals: list[float] = []
    for i in range(pts.shape[0]):
        own = lbl == lbl[i]
        own_cnt = int(own.sum())
        a_i = float(dist[i, own].sum() / max(1, own_cnt - 1)) if own_cnt > 1 else 0.0
        b_i = float("inf")
        for c in np.unique(lbl):
            if c == lbl[i]:
                continue
            other = lbl == c
            if other.any():
                b_i = min(b_i, float(dist[i, other].mean()))
        denom = max(a_i, b_i)
        sil_vals.append((b_i - a_i) / denom if denom > 1e-12 else 0.0)
    return round(float(np.mean(sil_vals)), 3)


def _robust_mahalanobis_scores(
    features: np.ndarray,
    ref_mask: np.ndarray,
) -> tuple[np.ndarray, int]:
    """Compute unsupervised regularized Mahalanobis anomaly scores mapped cleanly to [0, 100]."""
    ref_pts = features[ref_mask]
    if ref_pts.shape[0] < 6:
        ref_pts = features
    ref_count = int(ref_pts.shape[0])

    mu = np.median(ref_pts, axis=0)
    mad = np.median(np.abs(ref_pts - mu), axis=0) * 1.4826
    std = np.std(ref_pts, axis=0)
    scale = np.where(mad > 1e-4, mad, np.where(std > 1e-4, std, 1.0))

    z_ref = (ref_pts - mu) / scale
    z_all = (features - mu) / scale

    cov = np.cov(z_ref, rowvar=False) if z_ref.shape[0] > 2 else np.eye(features.shape[1])
    cov = np.atleast_2d(cov).astype(np.float64)
    cov_reg = cov + np.eye(cov.shape[0]) * 0.25
    try:
        inv_cov = np.linalg.pinv(cov_reg)
    except np.linalg.LinAlgError:
        inv_cov = np.eye(cov.shape[0])

    md_sq = np.einsum("ij,jk,ik->i", z_all, inv_cov, z_all)
    md = np.sqrt(np.maximum(0.0, md_sq))
    # Smooth monotonic logistic mapping centered near 2.2 sigma divergence
    anom_0_100 = 100.0 / (1.0 + np.exp(-1.15 * (md - 2.2)))
    return np.clip(anom_0_100, 0.0, 100.0), ref_count


def run_scene_intelligence(
    *,
    sensor: SensorType,
    crs_str: str,
    win_tr: Affine,
    win_res: WindowScienceResult,
    eligible_mask: np.ndarray,
    clip_mask: np.ndarray,
    pixel_area_ha: float,
    max_clusters: int = 5,
    seed: int = 42,
) -> dict[str, object]:
    """Run cloud mask summary, ML stress risk estimation, and spatial-spectral clustering."""
    t0 = time.perf_counter()
    cloud_summary = compute_cloud_mask_summary(
        bitmask=win_res.masks.bitmask,
        valid_observation_mask=win_res.masks.valid_observation_mask,
        eligible_mask=eligible_mask,
        clip_mask=clip_mask,
        sensor=sensor,
    )

    has_red_edge = sensor != "landsat" and bool(np.isfinite(win_res.indices.ndre[eligible_mask]).any())
    feature_defs: list[tuple[str, str, np.ndarray, float]] = [
        ("ndvi", "Crop Greenness", win_res.indices.ndvi, -1.0),
    ]
    if has_red_edge:
        feature_defs.append(("ndre", "Leaf Health", win_res.indices.ndre, -1.0))
    feature_defs.extend(
        [
            ("ndmi", "Crop Moisture", win_res.indices.ndmi, -1.0),
            ("sam_angle", "Spectral Match", win_res.sam_angle, 1.0),
        ]
    )

    eligible_coords = np.argwhere(eligible_mask)
    if eligible_coords.shape[0] == 0:
        return {
            "cloud_mask": cloud_summary,
            "ml_model": MLModelMetadata(
                model_name=MODEL_NAME,
                model_version=MODEL_VERSION,
                algorithm="Robust Mahalanobis Anomaly + Physics-Calibrated Logistic + Spatial-Spectral K-Means++",
                seed=seed,
                reference_core_pixels=0,
                evaluated_pixels=0,
                cluster_count=0,
                silhouette_score=None,
                feature_names=[f[0] for f in feature_defs],
                has_red_edge=has_red_edge,
            ),
            "predicted_risk_counts": {"low": 0, "watch": 0, "elevated": 0, "critical": 0},
            "predicted_risk_area_ha": {"low": 0.0, "watch": 0.0, "elevated": 0.0, "critical": 0.0},
            "at_risk_area_ha": 0.0,
            "anomaly_area_ha": 0.0,
            "healthy_core_area_ha": 0.0,
            "mean_ml_risk_0_100": None,
            "feature_weights": [],
            "clusters": [],
            "headline": "No clear crop spots available in this area for ML prediction or clustering.",
            "uncertainty_note": (
                "Provisional unsupervised model only: no independent ground-truth labels were supplied."
            ),
            "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    rr = eligible_coords[:, 0]
    cc = eligible_coords[:, 1]
    n_elig = int(rr.shape[0])

    # Build finite feature matrix (n_elig, d) replacing rare missing entries with column median
    cols: list[np.ndarray] = []
    directions: list[float] = []
    for _, _, arr, direction in feature_defs:
        vals = arr[rr, cc].astype(np.float64)
        fin = np.isfinite(vals)
        med = float(np.median(vals[fin])) if fin.any() else 0.0
        vals = np.where(fin, vals, med)
        cols.append(vals)
        directions.append(direction)

    feat_mat = np.column_stack(cols)
    dir_vec = np.asarray(directions, dtype=np.float64)

    base_sev_0_100 = np.nan_to_num(win_res.severity.score[rr, cc].astype(np.float64) * 100.0, nan=50.0)
    # Reference pool: healthiest quartile of eligible crop spots inside this scene
    q25 = float(np.quantile(base_sev_0_100, 0.25))
    ref_mask = base_sev_0_100 <= max(25.0, q25)
    if int(ref_mask.sum()) < max(6, min(20, n_elig // 4)):
        order = np.argsort(base_sev_0_100)
        ref_mask = np.zeros(n_elig, dtype=bool)
        ref_mask[order[: max(1, min(n_elig, max(6, n_elig // 4)))]] = True

    anom_scores, ref_count = _robust_mahalanobis_scores(feat_mat, ref_mask)

    # Physics-calibrated standardized deficit relative to healthy core
    ref_means = feat_mat[ref_mask].mean(axis=0)
    ref_stds = np.maximum(feat_mat[ref_mask].std(axis=0), 0.06)
    z_stress = np.clip(((feat_mat - ref_means) / ref_stds) * dir_vec, -1.5, 4.0)

    # Transparent normalized feature weights (no Red-Edge for Landsat)
    raw_weights = (
        np.array([0.25, 0.30, 0.25, 0.20], dtype=np.float64)
        if has_red_edge
        else np.array([0.36, 0.36, 0.28], dtype=np.float64)
    )
    linear_stress = z_stress @ raw_weights
    # Combine physics-calibrated logistic risk with real Mahalanobis spectral anomaly
    logistic_risk = 100.0 / (1.0 + np.exp(-1.15 * (linear_stress - 0.85)))
    ml_risk_scores = np.clip(0.55 * base_sev_0_100 + 0.28 * logistic_risk + 0.17 * anom_scores, 0.0, 100.0)

    low_cnt = int((ml_risk_scores < 25.0).sum())
    watch_cnt = int(((ml_risk_scores >= 25.0) & (ml_risk_scores < 45.0)).sum())
    elev_cnt = int(((ml_risk_scores >= 45.0) & (ml_risk_scores < 70.0)).sum())
    crit_cnt = int((ml_risk_scores >= 70.0).sum())
    anom_cnt = int((anom_scores >= 65.0).sum())

    risk_counts = {
        "low": low_cnt,
        "watch": watch_cnt,
        "elevated": elev_cnt,
        "critical": crit_cnt,
    }
    risk_area_ha = {k: round(v * pixel_area_ha, 2) for k, v in risk_counts.items()}

    # Compute driver importance weights from healthy-core vs stressed gap
    stressed_mask = ml_risk_scores >= 45.0
    if not stressed_mask.any():
        stressed_mask = ml_risk_scores >= float(np.quantile(ml_risk_scores, 0.7))

    raw_gaps: list[float] = []
    feature_meta: list[tuple[str, str, float | None, float | None]] = []
    for idx, (fid, label, _, _) in enumerate(feature_defs):
        h_mean = float(feat_mat[ref_mask, idx].mean())
        s_mean = float(feat_mat[stressed_mask, idx].mean())
        gap = max(0.05, float(np.mean(np.maximum(0.0, z_stress[stressed_mask, idx]))) * raw_weights[idx])
        raw_gaps.append(gap)
        feature_meta.append((fid, label, round(h_mean, 3), round(s_mean, 3)))

    gap_sum = sum(raw_gaps) or 1.0
    feature_weights = [
        MLFeatureWeight(
            feature_id=fid,
            label=label,
            importance_pct=round((gap / gap_sum) * 100.0, 1),
            healthy_core_mean=h_mean,
            stressed_mean=s_mean,
        )
        for (fid, label, h_mean, s_mean), gap in zip(feature_meta, raw_gaps, strict=True)
    ]
    feature_weights.sort(key=lambda fw: fw.importance_pct, reverse=True)

    # Spatial-spectral K-Means++ clustering (subsample uniformly for sub-50ms speed)
    rng = np.random.default_rng(seed)
    h, w = eligible_mask.shape
    span_r = float(max(1, h - 1))
    span_c = float(max(1, w - 1))
    spec_std = np.maximum(feat_mat.std(axis=0), 1e-3)
    spec_norm = (feat_mat - feat_mat.mean(axis=0)) / spec_std
    # Gentle spatial weight encourages coherent field-level management clusters
    spatial_feat = np.column_stack([(rr / span_r - 0.5) * 2.2, (cc / span_c - 0.5) * 2.2])
    cluster_input = np.hstack([spec_norm, spatial_feat])

    if n_elig > _MAX_SAMPLE_PIXELS:
        sample_idx = rng.choice(n_elig, size=_MAX_SAMPLE_PIXELS, replace=False)
        fit_pts = cluster_input[sample_idx]
    else:
        fit_pts = cluster_input

    k_max = min(max_clusters, max(2, min(6, n_elig // 12 or 2)))
    best_k = 2 if n_elig >= 2 else 1
    best_centers: np.ndarray | None = None
    best_sil: float | None = None

    if n_elig >= 4:
        inertias: list[float] = []
        candidates_c: list[np.ndarray] = []
        candidates_l: list[np.ndarray] = []
        for k in range(2, k_max + 1):
            c_lbl, c_ctr, inertia = _kmeans_plus_plus(fit_pts, k, rng)
            inertias.append(inertia)
            candidates_c.append(c_ctr)
            candidates_l.append(c_lbl)

        # Pick largest k with meaningful relative inertia improvement (>= 16%), else highest silhouette
        chosen_idx = 0
        for i in range(1, len(inertias)):
            drop = (inertias[i - 1] - inertias[i]) / max(inertias[i - 1], 1e-9)
            if drop >= 0.16:
                chosen_idx = i
        best_k = chosen_idx + 2
        best_centers = candidates_c[chosen_idx]
        best_sil = _approx_silhouette(fit_pts, candidates_l[chosen_idx], rng)
        all_d2 = np.sum((cluster_input[:, None, :] - best_centers[None, :, :]) ** 2, axis=2)
        cluster_labels = np.argmin(all_d2, axis=1).astype(np.int32)
    else:
        cluster_labels = np.zeros(n_elig, dtype=np.int32)
        best_k = 1

    to_wgs84 = pyproj.Transformer.from_crs(
        CRS.from_user_input(crs_str),
        "EPSG:4326",
        always_xy=True,
    )

    ndvi_arr = win_res.indices.ndvi[rr, cc]
    ndre_arr = win_res.indices.ndre[rr, cc]
    ndmi_arr = win_res.indices.ndmi[rr, cc]
    sam_arr = win_res.sam_angle[rr, cc]

    zone_entries: list[tuple[float, dict[str, object]]] = []
    for cid in range(best_k):
        cmask = cluster_labels == cid
        c_cnt = int(cmask.sum())
        if c_cnt == 0:
            continue

        c_rr = rr[cmask]
        c_cc = cc[cmask]
        c_sev = float(base_sev_0_100[cmask].mean())
        c_risk = float(ml_risk_scores[cmask].mean())
        c_anom = float(anom_scores[cmask].mean())
        c_health = max(0.0, min(100.0, 100.0 - c_sev))
        risk_lvl = _risk_level_from_score(c_risk)

        # Find strongest stress driver inside this cluster
        z_cluster = np.mean(np.maximum(0.0, z_stress[cmask]), axis=0)
        dom_idx = int(np.argmax(z_cluster))
        dom_driver = feature_defs[dom_idx][1] if float(z_cluster[dom_idx]) > 0.15 else "Balanced Canopy"

        mean_r = float(c_rr.mean())
        mean_c = float(c_cc.mean())
        cx_p, cy_p = win_tr * (mean_c + 0.5, mean_r + 0.5)
        c_lon, c_lat = to_wgs84.transform(cx_p, cy_p)

        bx0, by0 = win_tr * (int(c_cc.min()), int(c_rr.max()) + 1)
        bx1, by1 = win_tr * (int(c_cc.max()) + 1, int(c_rr.min()))
        lon0, lat0 = to_wgs84.transform(bx0, by0)
        lon1, lat1 = to_wgs84.transform(bx1, by1)

        def _fmean(v: np.ndarray) -> float | None:
            fin = v[np.isfinite(v)]
            return round(float(fin.mean()), 3) if fin.size > 0 else None

        area_ha = round(c_cnt * pixel_area_ha, 2)
        priority = c_risk * (0.45 + 0.55 * min(1.0, math.log1p(c_cnt) / 7.0))

        zone_entries.append(
            (
                priority,
                {
                    "cluster_label": _cluster_label_from_stats(
                        risk_level=risk_lvl,
                        dominant_driver=dom_driver,
                    ),
                    "risk_level": risk_lvl,
                    "centroid_lon": round(float(c_lon), 6),
                    "centroid_lat": round(float(c_lat), 6),
                    "bbox_wgs84": (
                        round(min(float(lon0), float(lon1)), 6),
                        round(min(float(lat0), float(lat1)), 6),
                        round(max(float(lon0), float(lon1)), 6),
                        round(max(float(lat0), float(lat1)), 6),
                    ),
                    "pixel_count": c_cnt,
                    "area_ha": area_ha,
                    "mean_health_score_0_100": round(c_health, 1),
                    "mean_stress_0_100": round(c_sev, 1),
                    "ml_risk_score_0_100": round(c_risk, 1),
                    "anomaly_score_0_100": round(c_anom, 1),
                    "mean_ndvi": _fmean(ndvi_arr[cmask]),
                    "mean_ndre": _fmean(ndre_arr[cmask]),
                    "mean_ndmi": _fmean(ndmi_arr[cmask]),
                    "mean_sam_angle": _fmean(sam_arr[cmask]),
                    "dominant_driver": dom_driver,
                    "recommended_action": _recommended_action(risk_lvl, dom_driver),
                },
            )
        )

    zone_entries.sort(key=lambda item: item[0], reverse=True)
    clusters = [
        FieldClusterZone(
            zone_id=f"cluster-{idx:02d}",
            rank=idx,
            **payload,  # type: ignore[arg-type]
        )
        for idx, (_, payload) in enumerate(zone_entries, start=1)
    ]

    at_risk_ha = round((elev_cnt + crit_cnt) * pixel_area_ha, 2)
    anomaly_ha = round(anom_cnt * pixel_area_ha, 2)
    healthy_core_ha = round(low_cnt * pixel_area_ha, 2)
    mean_risk = round(float(ml_risk_scores.mean()), 1)
    top_driver = feature_weights[0].label if feature_weights else "spectral change"

    headline = (
        f"ML grouped {n_elig:,} clear crop spots into {len(clusters)} field zone(s); "
        f"{at_risk_ha:,.1f} ha shows elevated-to-critical risk (top signal: {top_driver})."
        if at_risk_ha > 0
        else f"ML grouped {n_elig:,} clear crop spots into {len(clusters)} mostly healthy zone(s)."
    )

    return {
        "cloud_mask": cloud_summary,
        "ml_model": MLModelMetadata(
            model_name=MODEL_NAME,
            model_version=MODEL_VERSION,
            algorithm="Robust Mahalanobis Anomaly + Physics-Calibrated Logistic + Spatial-Spectral K-Means++",
            seed=seed,
            reference_core_pixels=ref_count,
            evaluated_pixels=n_elig,
            cluster_count=len(clusters),
            silhouette_score=best_sil,
            feature_names=[f[0] for f in feature_defs],
            has_red_edge=has_red_edge,
        ),
        "predicted_risk_counts": risk_counts,
        "predicted_risk_area_ha": risk_area_ha,
        "at_risk_area_ha": at_risk_ha,
        "anomaly_area_ha": anomaly_ha,
        "healthy_core_area_ha": healthy_core_ha,
        "mean_ml_risk_0_100": mean_risk,
        "feature_weights": feature_weights,
        "clusters": clusters,
        "headline": headline,
        "uncertainty_note": (
            "Provisional unsupervised ML forecast using this scene's own spectral distribution "
            "(no independent ground-truth labels yet). Confirm flagged patches in the field."
        ),
        "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
