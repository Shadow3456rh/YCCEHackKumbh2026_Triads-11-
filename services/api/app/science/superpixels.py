"""Pure-NumPy SLIC multi-spectral superpixel segmentation for field-coherent crop maps.

Segments only eligible agricultural pixels in combined (spectral + spatial) space so noisy
single-pixel speckles consolidate into coherent classified field parcels. Clouds, shadows,
water, snow, roofs, bare soil, and NoData masks are NEVER smeared or overwritten.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass

import numpy as np

from app.science.config import load_science_config
from app.science.engine import WindowScienceResult

# Cap working resolution for SLIC clustering so even 1M+ px scenes finish in < 500 ms.
_MAX_WORK_PIXELS = 180_000


@dataclass
class SuperpixelSegmentationResult:
    """Outputs of SLIC superpixel segmentation and per-superpixel classification."""

    labels: np.ndarray  # int32 (H, W), -1 where excluded/invalid
    stress_category_sp: np.ndarray  # uint8 (H, W), 0=excluded, 1..4=healthy..severe
    ndvi_u8_sp: np.ndarray  # uint8 (H, W), 0=NaN/outside, 1..255=scaled [0..1]
    step_px: int
    compactness: float
    superpixel_count: int
    eligible_pixels: int
    mean_pixels_per_superpixel: float
    reduction_ratio: float
    timing_ms: float


def choose_adaptive_step(height: int, width: int, requested_step: int | None = None) -> int:
    """Select a sensible superpixel grid spacing in pixels based on raster dimensions."""
    if requested_step is not None and requested_step >= 3:
        return int(min(32, requested_step))
    max_dim = max(height, width)
    if max_dim <= 80:
        return 4
    if max_dim <= 200:
        return 6
    if max_dim <= 450:
        return 8
    if max_dim <= 900:
        return 10
    return 12


def _build_feature_stack(win: WindowScienceResult, eligible_mask: np.ndarray) -> np.ndarray:
    """Build standardized (H, W, D) float32 feature stack over eligible crop pixels."""
    arrays: list[np.ndarray] = [win.indices.ndvi]
    if np.isfinite(win.indices.ndre[eligible_mask]).any():
        arrays.append(win.indices.ndre)
    if np.isfinite(win.indices.ndmi[eligible_mask]).any():
        arrays.append(win.indices.ndmi)
    if np.isfinite(win.sam_angle[eligible_mask]).any():
        arrays.append(win.sam_angle)

    h, w = eligible_mask.shape
    stack = np.zeros((h, w, len(arrays)), dtype=np.float32)
    for idx, arr in enumerate(arrays):
        vals = arr[eligible_mask]
        fin = np.isfinite(vals)
        if not fin.any():
            continue
        med = float(np.median(vals[fin]))
        std = float(np.std(vals[fin]))
        scale = std if std > 1e-4 else 1.0
        col = np.where(np.isfinite(arr), (arr - med) / scale, 0.0)
        stack[:, :, idx] = np.clip(col, -3.5, 3.5).astype(np.float32)
    return stack


def _run_slic_grid(
    features: np.ndarray,
    eligible: np.ndarray,
    *,
    step: int,
    compactness: float,
    n_iter: int,
) -> np.ndarray:
    """Vectorized SLIC local 3x3 cell search returning (H, W) int32 labels (-1 = excluded)."""
    h, w, d = features.shape
    gh = max(1, math.ceil(h / step))
    gw = max(1, math.ceil(w / step))
    n_cells = gh * gw

    rr, cc = np.indices((h, w), dtype=np.float32)
    # Initial cell center coordinates (grid centers)
    cy = np.minimum(h - 1, (np.arange(gh, dtype=np.float32) * step + step * 0.5))
    cx = np.minimum(w - 1, (np.arange(gw, dtype=np.float32) * step + step * 0.5))
    cy_grid, cx_grid = np.meshgrid(cy, cx, indexing="ij")
    cy_flat = cy_grid.ravel().astype(np.float32)
    cx_flat = cx_grid.ravel().astype(np.float32)

    # Compute local spectral gradient magnitude for boundary-avoiding seed perturbation
    grad = np.zeros((h, w), dtype=np.float32)
    if h > 2 and w > 2:
        gx = features[:, 2:, :] - features[:, :-2, :]
        gy = features[2:, :, :] - features[:-2, :, :]
        grad[:, 1:-1] += np.sum(gx * gx, axis=2)
        grad[1:-1, :] += np.sum(gy * gy, axis=2)

    # Snap seeds to the lowest-gradient eligible pixel inside a 3x3 window around grid center
    seed_feat = np.zeros((n_cells, d), dtype=np.float32)
    seed_active = np.zeros(n_cells, dtype=bool)
    for cell_idx in range(n_cells):
        r0 = int(round(cy_flat[cell_idx]))
        c0 = int(round(cx_flat[cell_idx]))
        ra = max(0, r0 - 1)
        rb = min(h, r0 + 2)
        ca = max(0, c0 - 1)
        cb = min(w, c0 + 2)
        sub_e = eligible[ra:rb, ca:cb]
        if not sub_e.any():
            # Search full cell box if center landed in cloud/NoData
            gr = cell_idx // gw
            gc = cell_idx % gw
            ra = gr * step
            rb = min(h, ra + step)
            ca = gc * step
            cb = min(w, ca + step)
            sub_e = eligible[ra:rb, ca:cb]
            if not sub_e.any():
                continue
        sub_g = np.where(sub_e, grad[ra:rb, ca:cb], np.inf)
        best = int(np.argmin(sub_g))
        br = ra + best // (cb - ca)
        bc = ca + best % (cb - ca)
        cy_flat[cell_idx] = float(br)
        cx_flat[cell_idx] = float(bc)
        seed_feat[cell_idx] = features[br, bc]
        seed_active[cell_idx] = True

    if not seed_active.any():
        return np.full((h, w), -1, dtype=np.int32)

    cell_r = np.minimum(gh - 1, (rr.astype(np.int32) // step))
    cell_c = np.minimum(gw - 1, (cc.astype(np.int32) // step))
    spatial_weight = float((compactness / max(1.0, float(step))) ** 2)

    # Active pixel flat indices (only eligible land participates in distance updates)
    er, ec = np.nonzero(eligible)
    ef = features[er, ec]  # (N_e, D)
    er_f = er.astype(np.float32)
    ec_f = ec.astype(np.float32)
    ecr = cell_r[er, ec]
    ecc = cell_c[er, ec]

    n_e = ef.shape[0]
    best_dist = np.full(n_e, np.inf, dtype=np.float32)
    best_lbl = np.full(n_e, -1, dtype=np.int32)

    for _ in range(max(1, n_iter)):
        best_dist.fill(np.inf)
        for dr in (-1, 0, 1):
            nr = np.clip(ecr + dr, 0, gh - 1)
            for dc in (-1, 0, 1):
                nc = np.clip(ecc + dc, 0, gw - 1)
                cid = nr * gw + nc
                active_mask = seed_active[cid]
                if not active_mask.any():
                    continue
                sf = seed_feat[cid]
                diff_f = ef - sf
                d_spec = np.sum(diff_f * diff_f, axis=1)
                dy = er_f - cy_flat[cid]
                dx = ec_f - cx_flat[cid]
                d_total = d_spec + spatial_weight * (dy * dy + dx * dx)
                better = active_mask & (d_total < best_dist)
                best_dist[better] = d_total[better]
                best_lbl[better] = cid[better]

        # Update active cluster centers with vectorized bincount
        valid_assign = best_lbl >= 0
        if not valid_assign.any():
            break
        v_lbl = best_lbl[valid_assign]
        counts = np.bincount(v_lbl, minlength=n_cells).astype(np.float32)
        non_empty = counts > 0
        seed_active = non_empty
        cy_flat[non_empty] = (
            np.bincount(v_lbl, weights=er_f[valid_assign], minlength=n_cells)[non_empty]
            / counts[non_empty]
        )
        cx_flat[non_empty] = (
            np.bincount(v_lbl, weights=ec_f[valid_assign], minlength=n_cells)[non_empty]
            / counts[non_empty]
        )
        for ch in range(d):
            w_ch = ef[valid_assign, ch]
            seed_feat[non_empty, ch] = (
                np.bincount(v_lbl, weights=w_ch, minlength=n_cells)[non_empty]
                / counts[non_empty]
            )

    labels = np.full((h, w), -1, dtype=np.int32)
    labels[er, ec] = best_lbl
    return labels


def _smooth_isolated_speckles(labels: np.ndarray, eligible: np.ndarray) -> np.ndarray:
    """Absorb isolated 1-pixel label speckles inside eligible regions using 4-neighbor mode."""
    h, w = labels.shape
    if h < 3 or w < 3:
        return labels
    out = labels.copy()
    center = labels[1:-1, 1:-1]
    up = labels[:-2, 1:-1]
    dn = labels[2:, 1:-1]
    lt = labels[1:-1, :-2]
    rt = labels[1:-1, 2:]
    elig_c = eligible[1:-1, 1:-1]

    # Replace pixel if it disagrees with all valid orthogonal neighbors and >= 3 agree
    # Fast vectorized check for unanimous/strong neighbor agreement:
    same_as_any = (center == up) | (center == dn) | (center == lt) | (center == rt)
    isolated = elig_c & (center >= 0) & (~same_as_any)
    if not isolated.any():
        return out

    # Candidate replacement prefers valid neighbor with highest local agreement
    replacement = np.where(up >= 0, up, np.where(dn >= 0, dn, np.where(lt >= 0, lt, rt)))
    for cand in (up, dn, lt, rt):
        score = (
            (cand == up).astype(np.int8)
            + (cand == dn).astype(np.int8)
            + (cand == lt).astype(np.int8)
            + (cand == rt).astype(np.int8)
        )
        use = isolated & (cand >= 0) & (score >= 2)
        replacement = np.where(use, cand, replacement)
    patch = out[1:-1, 1:-1]
    patch[isolated & (replacement >= 0)] = replacement[isolated & (replacement >= 0)]
    return out


def compute_superpixel_classification(
    win: WindowScienceResult,
    *,
    step_px: int | None = None,
    compactness: float = 0.85,
    n_iter: int = 5,
) -> SuperpixelSegmentationResult:
    """Segment eligible crop pixels via SLIC and classify each superpixel cleanly."""
    t0 = time.perf_counter()
    h, w = win.masks.eligible_mask.shape
    eligible = win.masks.eligible_mask.astype(bool, copy=False)
    elig_count = int(eligible.sum())

    step = choose_adaptive_step(h, w, step_px)
    orig_stress = win.severity.category_code.astype(np.uint8, copy=True)

    ndvi = win.indices.ndvi
    orig_ndvi_u8 = np.zeros((h, w), dtype=np.uint8)
    fin_ndvi = np.isfinite(ndvi)
    if fin_ndvi.any():
        orig_ndvi_u8[fin_ndvi] = np.clip(
            np.round(np.clip(ndvi[fin_ndvi], 0.0, 1.0) * 254.0) + 1.0, 1, 255
        ).astype(np.uint8)

    if elig_count == 0:
        return SuperpixelSegmentationResult(
            labels=np.full((h, w), -1, dtype=np.int32),
            stress_category_sp=orig_stress,
            ndvi_u8_sp=orig_ndvi_u8,
            step_px=step,
            compactness=compactness,
            superpixel_count=0,
            eligible_pixels=0,
            mean_pixels_per_superpixel=0.0,
            reduction_ratio=1.0,
            timing_ms=round((time.perf_counter() - t0) * 1000.0, 2),
        )

    features = _build_feature_stack(win, eligible)

    # Downsample strictly for label discovery on huge scenes, then map labels back cleanly
    stride = 1
    if (h * w) > _MAX_WORK_PIXELS:
        stride = max(2, int(math.ceil(math.sqrt((h * w) / _MAX_WORK_PIXELS))))
        sub_feat = features[::stride, ::stride, :]
        sub_elig = eligible[::stride, ::stride]
        sub_step = max(3, int(round(step / stride)))
        sub_labels = _run_slic_grid(
            sub_feat,
            sub_elig,
            step=sub_step,
            compactness=compactness,
            n_iter=n_iter,
        )
        # Nearest-neighbor upsample back to full grid without touching excluded pixels
        ry = np.minimum(sub_labels.shape[0] - 1, np.arange(h) // stride)
        rx = np.minimum(sub_labels.shape[1] - 1, np.arange(w) // stride)
        labels = sub_labels[ry[:, None], rx[None, :]].astype(np.int32, copy=True)
        labels[~eligible] = -1
    else:
        labels = _run_slic_grid(
            features,
            eligible,
            step=step,
            compactness=compactness,
            n_iter=n_iter,
        )

    labels = _smooth_isolated_speckles(labels, eligible)

    # Compact surviving superpixel IDs to contiguous 0..K-1 range
    valid_mask = eligible & (labels >= 0)
    raw_ids = labels[valid_mask]
    if raw_ids.size == 0:
        return SuperpixelSegmentationResult(
            labels=np.full((h, w), -1, dtype=np.int32),
            stress_category_sp=orig_stress,
            ndvi_u8_sp=orig_ndvi_u8,
            step_px=step,
            compactness=compactness,
            superpixel_count=0,
            eligible_pixels=elig_count,
            mean_pixels_per_superpixel=0.0,
            reduction_ratio=1.0,
            timing_ms=round((time.perf_counter() - t0) * 1000.0, 2),
        )

    unique_ids, compact_ids = np.unique(raw_ids, return_inverse=True)
    n_sp = int(unique_ids.size)
    compact_labels = np.full((h, w), -1, dtype=np.int32)
    compact_labels[valid_mask] = compact_ids.astype(np.int32)

    # Classify each superpixel using mean calibrated continuous stress score (canonical thresholds)
    sev_cfg = load_science_config()["severity"]["thresholds"]
    t_healthy = float(sev_cfg["healthy_max"])
    t_mild = float(sev_cfg["mild_max"])
    t_mod = float(sev_cfg["moderate_max"])

    scores = win.severity.score[valid_mask].astype(np.float64)
    fin_score = np.isfinite(scores)
    sp_stress_cat = np.zeros(n_sp, dtype=np.uint8)

    if fin_score.any():
        sp_sum = np.bincount(compact_ids[fin_score], weights=scores[fin_score], minlength=n_sp)
        sp_cnt = np.bincount(compact_ids[fin_score], minlength=n_sp)
        has_sc = sp_cnt > 0
        sp_mean = np.zeros(n_sp, dtype=np.float64)
        sp_mean[has_sc] = sp_sum[has_sc] / sp_cnt[has_sc]

        cats = np.ones(n_sp, dtype=np.uint8)
        cats[sp_mean >= t_healthy] = 2
        cats[sp_mean >= t_mild] = 3
        cats[sp_mean >= t_mod] = 4
        sp_stress_cat[has_sc] = cats[has_sc]

    stress_out = orig_stress.copy()
    # Keep exact original excluded/NoData values everywhere outside eligible segmented regions
    assigned_cat = sp_stress_cat[compact_ids]
    stress_out[valid_mask] = np.where(assigned_cat > 0, assigned_cat, orig_stress[valid_mask])

    # Smooth NDVI strictly per superpixel (mean finite NDVI) while preserving excluded pixels
    ndvi_vals = ndvi[valid_mask].astype(np.float64)
    fin_nv = np.isfinite(ndvi_vals)
    ndvi_u8_out = orig_ndvi_u8.copy()
    if fin_nv.any():
        nv_sum = np.bincount(compact_ids[fin_nv], weights=ndvi_vals[fin_nv], minlength=n_sp)
        nv_cnt = np.bincount(compact_ids[fin_nv], minlength=n_sp)
        nv_has = nv_cnt > 0
        nv_mean = np.zeros(n_sp, dtype=np.float64)
        nv_mean[nv_has] = nv_sum[nv_has] / nv_cnt[nv_has]
        nv_u8_sp = np.zeros(n_sp, dtype=np.uint8)
        nv_u8_sp[nv_has] = np.clip(
            np.round(np.clip(nv_mean[nv_has], 0.0, 1.0) * 254.0) + 1.0, 1, 255
        ).astype(np.uint8)
        assigned_nv = nv_u8_sp[compact_ids]
        ndvi_u8_out[valid_mask] = np.where(assigned_nv > 0, assigned_nv, orig_ndvi_u8[valid_mask])

    mean_px = round(elig_count / max(1, n_sp), 1)
    reduction = round(elig_count / max(1, n_sp), 1)

    return SuperpixelSegmentationResult(
        labels=compact_labels,
        stress_category_sp=stress_out,
        ndvi_u8_sp=ndvi_u8_out,
        step_px=step,
        compactness=compactness,
        superpixel_count=n_sp,
        eligible_pixels=elig_count,
        mean_pixels_per_superpixel=mean_px,
        reduction_ratio=reduction,
        timing_ms=round((time.perf_counter() - t0) * 1000.0, 2),
    )
