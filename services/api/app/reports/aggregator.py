"""Deterministic spatial report aggregator over clipped, quality-checked reflectance cubes."""

from __future__ import annotations

import hashlib
import math
import time
from collections import Counter, deque
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pyproj
from affine import Affine
from rasterio.crs import CRS
from rasterio.features import rasterize
from shapely.geometry import box, shape
from shapely.ops import transform as shapely_transform

from app.config import Settings
from app.providers.base import ProviderError
from app.registry.store import RegistryStore
from app.schemas.cubes import NormalizedCubeMetadata
from app.schemas.intelligence import SceneIntelligenceRequest, SceneIntelligenceResponse
from app.schemas.reports import (
    AreaBreakdown,
    DateToDateDelta,
    DistrictReportResponse,
    PriorityInspectionZone,
    ReportProvenance,
    ReportRequest,
)
from app.schemas.scenes import AOIInput, SceneRecord
from app.science.engine import SpectralScienceEngine, WindowScienceResult
from app.science.ml_model import run_scene_intelligence
from app.storage.cube_store import CubeStore, NormalizedCubeHandle

_CATEGORY_NAME_BY_ID = {
    0: "unknown",
    1: "healthy",
    2: "mild",
    3: "moderate",
    4: "severe",
}


def _finite_mean(values: np.ndarray, mask: np.ndarray) -> float | None:
    if not mask.any():
        return None
    sub = values[mask]
    finite = sub[np.isfinite(sub)]
    if finite.size == 0:
        return None
    return round(float(finite.mean()), 4)


def _compute_pixel_area_ha(meta: NormalizedCubeMetadata) -> tuple[float, str]:
    crs_obj = CRS.from_user_input(meta.crs)
    tr = Affine(*meta.transform)
    if crs_obj.is_projected:
        area_m2 = abs(float(tr.a * tr.e - tr.b * tr.d))
        return area_m2 / 10000.0, f"projected_affine_pixel_area ({meta.crs})"

    # Fallback geodesic approximation at scene center latitude for unprojected geographic CRS
    geod = pyproj.Geod(ellps="WGS84")
    mid_lon = (meta.bbox_wgs84[0] + meta.bbox_wgs84[2]) / 2.0
    mid_lat = (meta.bbox_wgs84[1] + meta.bbox_wgs84[3]) / 2.0
    _, _, dx_m = geod.inv(mid_lon, mid_lat, mid_lon + abs(tr.a), mid_lat)
    _, _, dy_m = geod.inv(mid_lon, mid_lat, mid_lon, mid_lat + abs(tr.e))
    return abs(dx_m * dy_m) / 10000.0, "wgs84_geodesic_pixel_area"


def _label_connected_clusters(mask: np.ndarray) -> tuple[np.ndarray, int]:
    """Label 4-connected foreground clusters without external runtime dependencies."""
    try:
        from scipy import ndimage  # type: ignore[import-untyped]

        labeled, count = ndimage.label(mask.astype(np.uint8))
        return labeled, int(count)
    except Exception:
        pass

    h, w = mask.shape
    labeled = np.zeros((h, w), dtype=np.int32)
    current_label = 0
    for start_r, start_c in np.argwhere(mask):
        sr, sc = int(start_r), int(start_c)
        if labeled[sr, sc] != 0:
            continue
        current_label += 1
        queue: deque[tuple[int, int]] = deque([(sr, sc)])
        labeled[sr, sc] = current_label
        while queue:
            r, c = queue.popleft()
            for nr, nc in ((r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)):
                if 0 <= nr < h and 0 <= nc < w and mask[nr, nc] and labeled[nr, nc] == 0:
                    labeled[nr, nc] = current_label
                    queue.append((nr, nc))
    return labeled, current_label


class ReportService:
    """Aggregates verified scientific outputs into honest district/AOI reports."""

    def __init__(
        self,
        settings: Settings,
        registry: RegistryStore,
        cube_store: CubeStore,
    ) -> None:
        self._settings = settings
        self._registry = registry
        self._cube_store = cube_store
        self._engine = SpectralScienceEngine()

    def _load_ready_scene(
        self,
        scene_id: str,
    ) -> tuple[SceneRecord, NormalizedCubeMetadata, NormalizedCubeHandle]:
        record = self._registry.get_scene(scene_id)
        if record is None:
            raise ProviderError(
                f"Scene '{scene_id}' not found in registry.",
                error_code="SCENE_NOT_FOUND",
                retryable=False,
            )
        meta = self._cube_store.load_metadata(
            record.sensor,
            record.scene_id,
            self._settings.pipeline_version,
        )
        if meta is None:
            raise ProviderError(
                f"Scene '{scene_id}' has not been prepared for analysis yet.",
                error_code="SCENE_NOT_PREPARED",
                retryable=False,
            )
        if not (
            Path(meta.reflectance_mmap_path).is_file() and Path(meta.quality_tif_path).is_file()
        ):
            raise ProviderError(
                f"Normalized artifacts missing on disk for '{scene_id}'.",
                error_code="LOCAL_ARTIFACT_MISSING",
                retryable=False,
            )
        return record, meta, self._cube_store.open_handle(meta)

    def _clip_aoi_window(
        self,
        meta: NormalizedCubeMetadata,
        aoi: AOIInput | None,
    ) -> tuple[
        int,
        int,
        int,
        int,
        np.ndarray,
        Affine,
        float,
        tuple[float, float, float, float],
        bool,
    ]:
        full_tr = Affine(*meta.transform)
        crs_obj = CRS.from_user_input(meta.crs)
        pixel_area_ha, _ = _compute_pixel_area_ha(meta)

        if aoi is None:
            h, w = meta.height, meta.width
            mask = np.ones((h, w), dtype=bool)
            total_ha = (h * w) * pixel_area_ha
            return 0, 0, h, w, mask, full_tr, total_ha, meta.bbox_wgs84, False

        wgs84_geom = shape(aoi.to_geojson())
        min_lon, min_lat, max_lon, max_lat = aoi.to_bbox()
        geod = pyproj.Geod(ellps="WGS84")
        geod_area_m2, _ = geod.geometry_area_perimeter(wgs84_geom)
        total_region_ha = abs(float(geod_area_m2)) / 10000.0

        to_scene = pyproj.Transformer.from_crs("EPSG:4326", crs_obj, always_xy=True)
        proj_geom = shapely_transform(to_scene.transform, wgs84_geom)

        scene_minx, scene_miny = full_tr * (0, meta.height)
        scene_maxx, scene_maxy = full_tr * (meta.width, 0)
        scene_box = box(
            min(scene_minx, scene_maxx),
            min(scene_miny, scene_maxy),
            max(scene_minx, scene_maxx),
            max(scene_miny, scene_maxy),
        )
        if proj_geom.disjoint(scene_box) or not proj_geom.intersects(scene_box):
            raise ProviderError(
                "Requested AOI/district geometry does not intersect normalized scene bounds.",
                error_code="NO_PIXEL_OVERLAP",
                retryable=False,
            )

        p_minx, p_miny, p_maxx, p_maxy = proj_geom.bounds
        c_a, r_a = ~full_tr * (p_minx, p_maxy)
        c_b, r_b = ~full_tr * (p_maxx, p_miny)

        r0 = max(0, int(math.floor(min(r_a, r_b))))
        r1 = min(meta.height, int(math.ceil(max(r_a, r_b))))
        c0 = max(0, int(math.floor(min(c_a, c_b))))
        c1 = min(meta.width, int(math.ceil(max(c_a, c_b))))

        if r1 <= r0 or c1 <= c0:
            raise ProviderError(
                "Requested AOI geometry produces zero overlapping raster pixels.",
                error_code="NO_PIXEL_OVERLAP",
                retryable=False,
            )

        win_h = r1 - r0
        win_w = c1 - c0
        win_tr = full_tr * Affine.translation(c0, r0)

        # all_touched=False uses pixel-center containment so adjacent non-overlapping polygons
        # never double-count shared boundary pixels.
        burned = rasterize(
            [(proj_geom, 1)],
            out_shape=(win_h, win_w),
            transform=win_tr,
            fill=0,
            all_touched=False,
            dtype=np.uint8,
        )
        clip_mask = burned == 1
        if not clip_mask.any():
            raise ProviderError(
                "Requested AOI/district geometry covers zero pixel centers inside this scene.",
                error_code="NO_PIXEL_OVERLAP",
                retryable=False,
            )

        partial_overlap = not scene_box.covers(proj_geom)
        return (
            r0,
            c0,
            win_h,
            win_w,
            clip_mask,
            win_tr,
            total_region_ha,
            (float(min_lon), float(min_lat), float(max_lon), float(max_lat)),
            partial_overlap,
        )

    def _derive_priority_zones(
        self,
        *,
        meta: NormalizedCubeMetadata,
        win_tr: Affine,
        win_res: WindowScienceResult,
        eligible_mask: np.ndarray,
        pixel_area_ha: float,
        top_k: int,
    ) -> list[PriorityInspectionZone]:
        # Stressed eligible pixels: severity category >= 2 (mild=2, moderate=3, severe=4)
        stressed_mask = eligible_mask & (win_res.severity.category_code >= 2)
        if not stressed_mask.any():
            return []

        labeled, count = _label_connected_clusters(stressed_mask)
        if count == 0:
            return []

        to_wgs84 = pyproj.Transformer.from_crs(
            CRS.from_user_input(meta.crs),
            "EPSG:4326",
            always_xy=True,
        )

        # Vectorized lookup of candidate cluster pixels
        coords = np.argwhere(labeled > 0)
        labels_for_coords = labeled[coords[:, 0], coords[:, 1]]
        order = np.argsort(labels_for_coords, kind="stable")
        sorted_labels = labels_for_coords[order]
        sorted_coords = coords[order]

        unique_labels, start_idx, counts = np.unique(
            sorted_labels, return_index=True, return_counts=True
        )

        candidates: list[tuple[float, dict[str, object]]] = []
        scores = win_res.severity.score
        cats = win_res.severity.category_code
        ndvi_arr = win_res.indices.ndvi
        ndre_arr = win_res.indices.ndre
        ndmi_arr = win_res.indices.ndmi

        for idx, lbl in enumerate(unique_labels):
            s = int(start_idx[idx])
            n = int(counts[idx])
            cluster_rc = sorted_coords[s : s + n]
            rr = cluster_rc[:, 0]
            cc = cluster_rc[:, 1]

            c_scores = scores[rr, cc]
            finite_scores = c_scores[np.isfinite(c_scores)]
            if finite_scores.size == 0:
                continue

            mean_sev = float(finite_scores.mean()) * 100.0
            max_sev = float(finite_scores.max()) * 100.0
            # Score priority by stressed extent weighted by severity
            priority_rank_score = n * (0.4 + 0.6 * (mean_sev / 100.0))

            c_cats = cats[rr, cc]
            dom_cat_id = int(np.bincount(c_cats).argmax())
            dom_cat = _CATEGORY_NAME_BY_ID.get(dom_cat_id, "mild")

            mean_r = float(rr.mean())
            mean_c = float(cc.mean())
            cx_proj, cy_proj = win_tr * (mean_c + 0.5, mean_r + 0.5)
            c_lon, c_lat = to_wgs84.transform(cx_proj, cy_proj)

            min_r, max_r = int(rr.min()), int(rr.max())
            min_c, max_c = int(cc.min()), int(cc.max())
            bx0, by0 = win_tr * (min_c, max_r + 1)
            bx1, by1 = win_tr * (max_c + 1, min_r)
            lon0, lat0 = to_wgs84.transform(bx0, by0)
            lon1, lat1 = to_wgs84.transform(bx1, by1)

            c_ndvi = ndvi_arr[rr, cc]
            c_ndre = ndre_arr[rr, cc]
            c_ndmi = ndmi_arr[rr, cc]
            mean_ndvi = (
                round(float(c_ndvi[np.isfinite(c_ndvi)].mean()), 4)
                if np.isfinite(c_ndvi).any()
                else None
            )
            mean_ndre = (
                round(float(c_ndre[np.isfinite(c_ndre)].mean()), 4)
                if np.isfinite(c_ndre).any()
                else None
            )
            mean_ndmi = (
                round(float(c_ndmi[np.isfinite(c_ndmi)].mean()), 4)
                if np.isfinite(c_ndmi).any()
                else None
            )

            indicators: list[str] = []
            if mean_ndre is not None and mean_ndre < 0.25:
                indicators.append("depressed red-edge chlorophyll index (NDRE)")
            if mean_ndmi is not None and mean_ndmi < 0.12:
                indicators.append("reduced canopy moisture signal (NDMI)")
            if mean_ndvi is not None and mean_ndvi < 0.35:
                indicators.append("low greenness fraction (NDVI)")
            if not indicators:
                indicators.append("elevated spectral divergence from regional baseline")

            action = (
                "Schedule ground scouting to inspect crop stand vigor, soil moisture, "
                "and biotic/abiotic stressors; confirm cause before field intervention."
                if dom_cat in {"moderate", "severe"}
                else "Monitor on subsequent satellite overpass and check plot boundary/crop stage."
            )

            candidates.append(
                (
                    priority_rank_score,
                    {
                        "raw_label": int(lbl),
                        "centroid_lon": round(float(c_lon), 6),
                        "centroid_lat": round(float(c_lat), 6),
                        "bbox_wgs84": (
                            round(min(float(lon0), float(lon1)), 6),
                            round(min(float(lat0), float(lat1)), 6),
                            round(max(float(lon0), float(lon1)), 6),
                            round(max(float(lat0), float(lat1)), 6),
                        ),
                        "pixel_count": n,
                        "area_ha": round(n * pixel_area_ha, 3),
                        "mean_severity_0_100": round(mean_sev, 2),
                        "max_severity_0_100": round(max_sev, 2),
                        "severity_category": dom_cat,
                        "mean_ndvi": mean_ndvi,
                        "mean_ndre": mean_ndre,
                        "mean_ndmi": mean_ndmi,
                        "contributing_indicators": indicators,
                        "recommended_action": action,
                    },
                )
            )

        # Filter out isolated 1-pixel noise speckles when coherent multi-pixel clusters exist.
        multi_px_candidates = [c for c in candidates if int(c[1]["pixel_count"]) >= 4]  # type: ignore[arg-type]
        if multi_px_candidates:
            candidates = multi_px_candidates
        candidates.sort(key=lambda item: item[0], reverse=True)
        zones: list[PriorityInspectionZone] = []
        for rank_idx, (_, info) in enumerate(candidates[:top_k], start=1):
            zones.append(
                PriorityInspectionZone(
                    zone_id=f"zone-{rank_idx:02d}",
                    rank=rank_idx,
                    centroid_lon=float(info["centroid_lon"]),  # type: ignore[arg-type]
                    centroid_lat=float(info["centroid_lat"]),  # type: ignore[arg-type]
                    bbox_wgs84=info["bbox_wgs84"],  # type: ignore[arg-type]
                    pixel_count=int(info["pixel_count"]),  # type: ignore[arg-type]
                    area_ha=float(info["area_ha"]),  # type: ignore[arg-type]
                    mean_severity_0_100=float(info["mean_severity_0_100"]),  # type: ignore[arg-type]
                    max_severity_0_100=float(info["max_severity_0_100"]),  # type: ignore[arg-type]
                    severity_category=str(info["severity_category"]),
                    mean_ndvi=info["mean_ndvi"],  # type: ignore[arg-type]
                    mean_ndre=info["mean_ndre"],  # type: ignore[arg-type]
                    mean_ndmi=info["mean_ndmi"],  # type: ignore[arg-type]
                    contributing_indicators=list(info["contributing_indicators"]),  # type: ignore[arg-type]
                    recommended_action=str(info["recommended_action"]),
                )
            )
        return zones

    def _compute_temporal_delta(
        self,
        *,
        record: SceneRecord,
        meta: NormalizedCubeMetadata,
        win_res: WindowScienceResult,
        eligible_mask: np.ndarray,
        r0: int,
        c0: int,
        win_h: int,
        win_w: int,
        comparison_scene_id: str | None,
    ) -> DateToDateDelta | None:
        base_record: SceneRecord | None = None
        base_meta: NormalizedCubeMetadata | None = None

        if comparison_scene_id:
            if comparison_scene_id == record.scene_id:
                return None
            base_record, base_meta, base_handle = self._load_ready_scene(comparison_scene_id)
        else:
            candidates, _ = self._registry.list_scenes(sensor=record.sensor, limit=30)
            earlier: list[tuple[SceneRecord, NormalizedCubeMetadata]] = []
            for item in candidates:
                if item.scene_id == record.scene_id or item.acquired_at >= record.acquired_at:
                    continue
                other_meta = self._cube_store.load_metadata(
                    item.sensor, item.scene_id, self._settings.pipeline_version
                )
                if (
                    other_meta is not None
                    and other_meta.crs == meta.crs
                    and other_meta.width == meta.width
                    and other_meta.height == meta.height
                    and np.allclose(other_meta.transform, meta.transform, atol=1e-4)
                ):
                    earlier.append((item, other_meta))
            if not earlier:
                return None
            earlier.sort(key=lambda pair: pair[0].acquired_at, reverse=True)
            base_record, base_meta = earlier[0]
            if not (
                Path(base_meta.reflectance_mmap_path).is_file()
                and Path(base_meta.quality_tif_path).is_file()
            ):
                return None
            base_handle = self._cube_store.open_handle(base_meta)

        if base_meta.sensor != meta.sensor:
            raise ProviderError(
                f"Cannot compare cross-sensor scenes ({meta.sensor} vs {base_meta.sensor}).",
                error_code="CROSS_SENSOR_TEMPORAL_ERROR",
                retryable=False,
            )
        if (
            base_meta.crs != meta.crs
            or base_meta.width != meta.width
            or base_meta.height != meta.height
            or not np.allclose(base_meta.transform, meta.transform, atol=1e-4)
        ):
            raise ProviderError(
                f"Comparison scene '{base_record.scene_id}' is not co-registered to target scene.",
                error_code="GRID_NOT_COREGISTERED",
                retryable=False,
            )

        base_res = self._engine.analyze_window(
            base_handle,
            r0,
            c0,
            win_h,
            win_w,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )
        common = eligible_mask & base_res.masks.eligible_mask
        common_px = int(common.sum())
        days_between = abs((record.acquired_at - base_record.acquired_at).days)

        if common_px == 0:
            return DateToDateDelta(
                baseline_scene_id=base_record.scene_id,
                baseline_acquired_at=base_record.acquired_at,
                target_scene_id=record.scene_id,
                target_acquired_at=record.acquired_at,
                days_between=days_between,
                common_eligible_pixels=0,
                note=(
                    "Zero common cloud-free eligible agricultural pixels overlapped "
                    "between dates."
                ),
            )

        d_ndvi = _finite_mean(win_res.indices.ndvi - base_res.indices.ndvi, common)
        d_ndre = _finite_mean(win_res.indices.ndre - base_res.indices.ndre, common)
        d_ndmi = _finite_mean(win_res.indices.ndmi - base_res.indices.ndmi, common)
        d_sev = _finite_mean((win_res.severity.score - base_res.severity.score) * 100.0, common)

        return DateToDateDelta(
            baseline_scene_id=base_record.scene_id,
            baseline_acquired_at=base_record.acquired_at,
            target_scene_id=record.scene_id,
            target_acquired_at=record.acquired_at,
            days_between=days_between,
            common_eligible_pixels=common_px,
            mean_delta_ndvi=d_ndvi,
            mean_delta_ndre=d_ndre,
            mean_delta_ndmi=d_ndmi,
            mean_delta_severity_0_100=d_sev,
            note=(
                f"Matched {common_px:,} valid common pixels across {days_between} day(s) "
                f"between same-sensor {meta.sensor.upper()} acquisitions."
            ),
        )

    def generate_report(self, req: ReportRequest) -> DistrictReportResponse:
        t0 = time.perf_counter()
        record, meta, handle = self._load_ready_scene(req.scene_id)
        px_area_ha, area_method = _compute_pixel_area_ha(meta)

        (
            r0,
            c0,
            win_h,
            win_w,
            clip_mask,
            win_tr,
            total_region_ha,
            aoi_bbox_wgs84,
            partial_overlap,
        ) = self._clip_aoi_window(meta, req.aoi)

        win_res = self._engine.analyze_window(
            handle,
            r0,
            c0,
            win_h,
            win_w,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )

        total_clipped = int(clip_mask.sum())
        valid_mask = clip_mask & win_res.masks.valid_observation_mask
        eligible_mask = clip_mask & win_res.masks.eligible_mask
        excluded_mask = clip_mask & (~win_res.masks.eligible_mask)

        valid_px = int(valid_mask.sum())
        eligible_px = int(eligible_mask.sum())
        excluded_px = int(excluded_mask.sum())

        observed_ha = round(total_clipped * px_area_ha, 3)
        valid_ha = round(valid_px * px_area_ha, 3)
        analyzed_ha = round(eligible_px * px_area_ha, 3)
        excluded_ha = round(excluded_px * px_area_ha, 3)
        unobserved_ha = round(max(0.0, total_region_ha - observed_ha), 3)

        cats_eligible = win_res.severity.category_code[eligible_mask]
        sev_counts = {
            "healthy": int((cats_eligible == 1).sum()),
            "mild": int((cats_eligible == 2).sum()),
            "moderate": int((cats_eligible == 3).sum()),
            "severe": int((cats_eligible == 4).sum()),
            "unknown": int((cats_eligible == 0).sum()) + excluded_px,
        }

        healthy_ha = round(sev_counts["healthy"] * px_area_ha, 3)
        mild_ha = round(sev_counts["mild"] * px_area_ha, 3)
        moderate_ha = round(sev_counts["moderate"] * px_area_ha, 3)
        severe_ha = round(sev_counts["severe"] * px_area_ha, 3)
        potential_stress_px = sev_counts["mild"] + sev_counts["moderate"] + sev_counts["severe"]
        potential_stress_ha = round(potential_stress_px * px_area_ha, 3)

        # Clipped exclusion reasons (summed per reason bitflag inside clip_mask)
        reason_bits = win_res.masks.bitmask[clip_mask]
        reason_counts: dict[str, int] = {}
        from app.science.masks import REASON_CODES  # local import keeps top tidy

        for bit, code in REASON_CODES.items():
            cnt = int(((reason_bits & int(bit)) != 0).sum())
            if cnt > 0:
                reason_counts[code] = cnt

        naive_flagged = int((win_res.naive_baseline_flagged & clip_mask).sum())

        reconciliation_ok = total_clipped == (eligible_px + excluded_px) and abs(
            observed_ha - (analyzed_ha + excluded_ha)
        ) <= max(px_area_ha, 0.05)

        area_breakdown = AreaBreakdown(
            total_region_area_ha=round(total_region_ha, 3),
            observed_area_ha=observed_ha,
            valid_observation_area_ha=valid_ha,
            analyzed_agricultural_area_ha=analyzed_ha,
            excluded_or_unknown_area_ha=excluded_ha,
            unobserved_outside_scene_area_ha=unobserved_ha,
            healthy_area_ha=healthy_ha,
            mild_stress_area_ha=mild_ha,
            moderate_stress_area_ha=moderate_ha,
            severe_stress_area_ha=severe_ha,
            total_potential_stress_area_ha=potential_stress_ha,
            total_clipped_pixels=total_clipped,
            valid_observation_pixels=valid_px,
            eligible_pixels=eligible_px,
            excluded_pixels=excluded_px,
            usable_coverage_pct_of_observed=round((valid_px / max(1, total_clipped)) * 100.0, 2),
            eligible_coverage_pct_of_observed=round(
                (eligible_px / max(1, total_clipped)) * 100.0, 2
            ),
            potential_stress_pct_of_eligible=round(
                (potential_stress_px / max(1, eligible_px)) * 100.0, 2
            ),
            severe_stress_pct_of_eligible=round(
                (sev_counts["severe"] / max(1, eligible_px)) * 100.0, 2
            ),
            pixel_area_ha=round(px_area_ha, 6),
            area_calculation_method=area_method,
            reconciliation_ok=reconciliation_ok,
        )

        zones = self._derive_priority_zones(
            meta=meta,
            win_tr=win_tr,
            win_res=win_res,
            eligible_mask=eligible_mask,
            pixel_area_ha=px_area_ha,
            top_k=req.top_k_zones,
        )

        temporal_delta = self._compute_temporal_delta(
            record=record,
            meta=meta,
            win_res=win_res,
            eligible_mask=eligible_mask,
            r0=r0,
            c0=c0,
            win_h=win_h,
            win_w=win_w,
            comparison_scene_id=req.comparison_scene_id,
        )

        scope_label = {
            "user_aoi": f"User-Selected AOI ({req.scope_name})",
            "farm_polygon": f"Farm Polygon ({req.scope_name})",
            "verified_district": f"Verified District ({req.scope_name})",
        }[req.scope_type]

        pct_usable = area_breakdown.usable_coverage_pct_of_observed
        pct_stress = area_breakdown.potential_stress_pct_of_eligible
        headline = (
            f"{scope_label}: {analyzed_ha:,.1f} ha analyzed cropland out of "
            f"{observed_ha:,.1f} ha observed ({pct_usable:.1f}% cloud-free valid "
            f"pixels). Provisional spectral stress detected on "
            f"{potential_stress_ha:,.1f} ha ({pct_stress:.1f}% of eligible area), "
            f"including {severe_ha:,.1f} ha severe anomaly."
        )

        guidance: list[str] = []
        if zones:
            top = zones[0]
            inds = "; ".join(top.contributing_indicators)
            guidance.append(
                f"Prioritize field scouting at {top.zone_id} ({top.centroid_lat:.4f}N, "
                f"{top.centroid_lon:.4f}E, {top.area_ha:.1f} ha, mean severity "
                f"{top.mean_severity_0_100:.1f}/100) focusing on {inds}."
            )
        else:
            guidance.append(
                "No contiguous mild-to-severe agricultural stress clusters met "
                "reporting threshold; continue routine overpass monitoring."
            )
        guidance.append(
            f"Confounder masking excluded {excluded_ha:,.1f} ha ({excluded_px:,} px) of "
            f"clouds, shadows, water, bright roofs, or persistent bare soil before stress "
            f"aggregation; baseline red-band thresholding alone would flag "
            f"{naive_flagged:,} unmasked pixels."
        )
        if req.scope_type != "verified_district":
            guidance.append(
                "Reported geometry is a user AOI/farm boundary, not a cadastral district "
                "polygon; supply verified administrative geometry for official reporting."
            )

        min_wl = min(meta.wavelengths_nm)
        max_wl = max(meta.wavelengths_nm)
        caveats = [
            "Provisional satellite reflectance indicator (0-100 scale): measures "
            "chlorophyll/red-edge and canopy water divergence, not a validated ground "
            "probability or definitive disease/nutrient diagnosis.",
            "Do not issue fertilizer rates, pesticide prescriptions, or irrigation "
            "schedules solely from unverified orbital indices without physical field "
            "inspection and soil/agronomy confirmation.",
            f"Sensor resolution context: {meta.sensor.upper()} analysis grid at "
            f"{meta.analysis_resolution_m:.0f} m (wavelength span {min_wl:.0f}-"
            f"{max_wl:.0f} nm across {meta.band_count} bands).",
        ]
        if partial_overlap:
            caveats.append(
                f"Partial scene overlap: {unobserved_ha:,.1f} ha of the requested region "
                "lies outside this acquisition footprint."
            )

        provenance = ReportProvenance(
            scene_id=record.scene_id,
            source_item_id=record.source_item_id,
            collection_id=record.collection_id,
            sensor=record.sensor,
            product=record.product,
            version=record.version,
            acquisition_mode=record.acquisition_mode,
            acquired_at=record.acquired_at,
            ingested_at=record.ingested_at,
            last_updated_at=datetime.now(UTC),
            crs=meta.crs,
            analysis_resolution_m=meta.analysis_resolution_m,
            native_resolutions_m=meta.native_resolutions_m,
            wavelength_range_nm=(
                round(float(min(meta.wavelengths_nm)), 2),
                round(float(max(meta.wavelengths_nm)), 2),
            ),
            band_count=meta.band_count,
            pipeline_version=self._settings.pipeline_version,
            config_version=self._engine.config_version,
            generator_mode="deterministic_offline",
        )

        # Ensure Counter import used cleanly for stable diagnostics if extended
        _ = Counter

        fingerprint = "|".join(
            [
                record.scene_id,
                req.scope_type,
                req.scope_name,
                req.boundary_source or "",
                str(aoi_bbox_wgs84),
                req.comparison_scene_id or "",
                self._engine.config_version,
                self._settings.pipeline_version,
            ]
        )
        deterministic_id = hashlib.sha256(fingerprint.encode("utf-8")).hexdigest()[:12]

        elapsed = round((time.perf_counter() - t0) * 1000.0, 3)
        return DistrictReportResponse(
            report_id=f"rep-{deterministic_id}",
            generated_at=datetime.now(UTC),
            scope_type=req.scope_type,
            scope_name=req.scope_name,
            boundary_source=req.boundary_source,
            aoi_bbox_wgs84=aoi_bbox_wgs84,
            partial_scene_overlap=partial_overlap,
            area_breakdown=area_breakdown,
            severity_counts=sev_counts,
            exclusion_reason_counts=reason_counts,
            naive_baseline_flagged_pixels=naive_flagged,
            temporal_delta=temporal_delta,
            priority_zones=zones,
            provenance=provenance,
            headline_summary=headline,
            field_verification_guidance=guidance,
            scientific_caveats=caveats,
            timing_ms=elapsed,
        )

    def compute_intelligence(self, req: SceneIntelligenceRequest) -> SceneIntelligenceResponse:
        """Compute cloud-mask breakdown, scene-adaptive ML stress risk, and K-Means++ clusters."""
        record, meta, handle = self._load_ready_scene(req.scene_id)
        px_area_ha, _ = _compute_pixel_area_ha(meta)

        r0, c0, win_h, win_w, clip_mask, win_tr, _, _, _ = self._clip_aoi_window(meta, req.aoi)
        win_res = self._engine.analyze_window(
            handle,
            r0,
            c0,
            win_h,
            win_w,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )
        eligible_mask = clip_mask & win_res.masks.eligible_mask
        intel = run_scene_intelligence(
            sensor=meta.sensor,
            crs_str=meta.crs,
            win_tr=win_tr,
            win_res=win_res,
            eligible_mask=eligible_mask,
            clip_mask=clip_mask,
            pixel_area_ha=px_area_ha,
            max_clusters=req.max_clusters,
            seed=req.seed,
        )
        return SceneIntelligenceResponse(
            scene_id=record.scene_id,
            sensor=meta.sensor,
            acquired_at=record.acquired_at,
            analysis_resolution_m=meta.analysis_resolution_m,
            **intel,  # type: ignore[arg-type]
        )
