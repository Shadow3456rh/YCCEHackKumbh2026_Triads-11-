"""Runtime pixel inspection and AOI summary service backed by CubeStore and science engine."""

from __future__ import annotations

import math
import time
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pyproj
from affine import Affine
from rasterio.crs import CRS

from app.config import Settings
from app.geo.grid import lonlat_to_rowcol
from app.observability.timing import RuntimeMetricsTracker
from app.providers.base import ProviderError
from app.registry.store import RegistryStore
from app.schemas.cubes import NormalizedCubeMetadata
from app.schemas.runtime import (
    AnalysisSummaryResponse,
    PixelIndices,
    PixelReferenceSpectrum,
    PixelResponse,
    PixelSeverity,
    TemporalPixelObservation,
)
from app.schemas.scenes import AOIInput, SceneRecord
from app.science.config import load_science_config
from app.science.engine import SpectralScienceEngine, WindowScienceResult
from app.science.masks import compute_valid_wavelength_mask, decode_reason_bitmask
from app.science.sam import build_reference_vector
from app.science.temporal import TemporalObservation, analyze_temporal_stack
from app.storage.cube_store import CubeStore, NormalizedCubeHandle


@dataclass(frozen=True)
class _SceneStaticContext:
    """Bounded per-scene static metadata cache (never caches pixel responses)."""

    registry_total: int
    record: SceneRecord
    meta: NormalizedCubeMetadata
    ref_spectrum: PixelReferenceSpectrum
    water_vapor_flags: tuple[bool, ...]
    category_names: dict[int, str]
    peer_metas: tuple[NormalizedCubeMetadata, ...]


def _finite_or_none(val: float | None, *, digits: int = 6) -> float | None:
    if val is None:
        return None
    f = float(val)
    return round(f, digits) if math.isfinite(f) else None


def _is_water_vapor_band(wavelength_nm: float) -> bool:
    windows = load_science_config()["emit_water_vapor_exclusion_nm"]
    return any(float(lo) <= wavelength_nm <= float(hi) for lo, hi in windows)


class RuntimeAnalysisService:
    """Serves sub-second pixel spectral inspection and zonal summaries from local cubes."""

    def __init__(
        self,
        settings: Settings,
        registry: RegistryStore,
        cube_store: CubeStore,
        metrics: RuntimeMetricsTracker | None = None,
    ) -> None:
        self._settings = settings
        self._registry = registry
        self._cube_store = cube_store
        self._metrics = metrics
        self._engine = SpectralScienceEngine()
        self._scene_ctx_cache: OrderedDict[str, _SceneStaticContext] = OrderedDict()
        self._max_cached_scenes = 32

    def load_ready_scene(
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
                f"Scene '{scene_id}' has not been prepared for analysis yet. "
                "Call POST /api/v1/scenes/{scene_id}/prepare first.",
                error_code="SCENE_NOT_PREPARED",
                retryable=False,
            )

        if not (
            Path(meta.reflectance_mmap_path).is_file()
            and Path(meta.quality_tif_path).is_file()
        ):
            raise ProviderError(
                f"Normalized cube files missing on disk for '{scene_id}'.",
                error_code="LOCAL_ARTIFACT_MISSING",
                retryable=False,
            )

        handle = self._cube_store.open_handle(meta)
        return record, meta, handle

    def _get_scene_context(self, scene_id: str) -> _SceneStaticContext:
        _, total_count = self._registry.list_scenes(limit=1)
        cached = self._scene_ctx_cache.get(scene_id)
        if cached is not None and cached.registry_total == total_count:
            if (
                Path(cached.meta.reflectance_mmap_path).is_file()
                and Path(cached.meta.quality_tif_path).is_file()
            ):
                self._scene_ctx_cache.move_to_end(scene_id)
                return cached
            self._scene_ctx_cache.pop(scene_id, None)

        record, meta, _ = self.load_ready_scene(scene_id)
        sci_cfg = load_science_config()
        valid_band_mask = compute_valid_wavelength_mask(
            meta.wavelengths_nm,
            meta.good_wavelengths,
            meta.sensor,
        )
        ref_vec, active_ref, _ = build_reference_vector(
            sensor=meta.sensor,
            band_names=meta.bands,
            wavelengths_nm=meta.wavelengths_nm,
            valid_band_mask=valid_band_mask,
        )
        ref_spectrum = PixelReferenceSpectrum(
            source=f"configs/science.json#{meta.sensor}",
            wavelengths_nm=[
                round(float(meta.wavelengths_nm[i]), 3)
                for i in range(len(meta.bands))
                if active_ref[i]
            ],
            reflectance=[
                round(float(ref_vec[i]), 6)
                for i in range(len(meta.bands))
                if active_ref[i]
            ],
        )
        wv_flags = tuple(
            meta.sensor == "emit" and _is_water_vapor_band(float(wl))
            for wl in meta.wavelengths_nm
        )
        cat_names = {int(k): str(v) for k, v in sci_cfg["severity"]["categories"].items()}

        peers_list: list[NormalizedCubeMetadata] = []
        same_sensor, _ = self._registry.list_scenes(sensor=record.sensor, limit=25)
        for item in same_sensor:
            other_meta = self._cube_store.load_metadata(
                item.sensor,
                item.scene_id,
                self._settings.pipeline_version,
            )
            if other_meta is None:
                continue
            if (
                other_meta.crs != meta.crs
                or other_meta.width != meta.width
                or other_meta.height != meta.height
                or not np.allclose(other_meta.transform, meta.transform, atol=1e-4)
            ):
                continue
            if (
                Path(other_meta.reflectance_mmap_path).is_file()
                and Path(other_meta.quality_tif_path).is_file()
            ):
                peers_list.append(other_meta)

        ctx = _SceneStaticContext(
            registry_total=total_count,
            record=record,
            meta=meta,
            ref_spectrum=ref_spectrum,
            water_vapor_flags=wv_flags,
            category_names=cat_names,
            peer_metas=tuple(peers_list),
        )
        self._scene_ctx_cache[scene_id] = ctx
        while len(self._scene_ctx_cache) > self._max_cached_scenes:
            self._scene_ctx_cache.popitem(last=False)
        return ctx

    def _collect_pixel_history(
        self,
        *,
        ctx: _SceneStaticContext,
        row: int,
        col: int,
    ) -> tuple[
        list[TemporalPixelObservation],
        float | None,
        str | None,
        float | None,
        WindowScienceResult | None,
    ]:
        """Read 1x1 pixel slice across co-registered same-sensor normalized scenes."""
        if len(ctx.peer_metas) < 2:
            return [], None, None, None, None

        obs_list: list[TemporalObservation] = []
        for other_meta in ctx.peer_metas:
            other_handle = self._cube_store.open_handle(other_meta)
            rfl_1x1, q_1x1 = other_handle.read_window(row, col, 1, 1)
            valid_1x1 = (
                q_1x1[1].astype(bool)
                if q_1x1.shape[0] > 1
                else np.isfinite(rfl_1x1).any(axis=2)
            )
            obs_list.append(
                TemporalObservation(
                    scene_id=other_meta.scene_id,
                    sensor=other_meta.sensor,
                    acquired_at=other_meta.acquired_at,
                    cube_bip=rfl_1x1,
                    quality_class=q_1x1[0],
                    valid_data_mask=valid_1x1,
                    crs=other_meta.crs,
                    transform=other_meta.transform,
                    width=1,
                    height=1,
                    band_names=other_meta.bands,
                    wavelengths_nm=other_meta.wavelengths_nm,
                    good_wavelengths=other_meta.good_wavelengths,
                )
            )

        stack = analyze_temporal_stack(obs_list)
        history: list[TemporalPixelObservation] = []
        target_sev_0_100: float | None = None
        target_cat: str | None = None
        target_hist_max_ndvi: float | None = None
        target_win_res: WindowScienceResult | None = None

        for step in stack.steps:
            bitmask = int(step.science.masks.bitmask[0, 0])
            sev_val = _finite_or_none(float(step.severity_0_100[0, 0]), digits=2)
            history.append(
                TemporalPixelObservation(
                    scene_id=step.scene_id,
                    acquired_at=step.acquired_at,
                    valid_observation=bool(step.science.masks.valid_observation_mask[0, 0]),
                    ndvi=_finite_or_none(float(step.science.indices.ndvi[0, 0])),
                    ndre=_finite_or_none(float(step.science.indices.ndre[0, 0])),
                    ndmi=_finite_or_none(float(step.science.indices.ndmi[0, 0])),
                    sam_angle=_finite_or_none(float(step.science.sam_angle[0, 0])),
                    severity_0_100=sev_val,
                    rejection_reasons=decode_reason_bitmask(bitmask),
                )
            )
            if step.scene_id == ctx.record.scene_id:
                target_sev_0_100 = sev_val
                target_win_res = step.science
                if not bool(step.reference.insufficient_history[0, 0]):
                    cat_code = int(step.severity_category[0, 0])
                    target_cat = ctx.category_names.get(cat_code, "unknown")
                if np.isfinite(step.reference.historical_max_ndvi[0, 0]):
                    target_hist_max_ndvi = float(step.reference.historical_max_ndvi[0, 0])

        return history, target_sev_0_100, target_cat, target_hist_max_ndvi, target_win_res

    def query_pixel(
        self,
        scene_id: str,
        lon: float,
        lat: float,
        *,
        include_history: bool = True,
    ) -> PixelResponse:
        t0 = time.perf_counter()
        try:
            ctx = self._get_scene_context(scene_id)
            record = ctx.record
            meta = ctx.meta
            handle = self._cube_store.open_handle(meta)
        except Exception:
            if self._metrics is not None:
                self._metrics.record_pixel_query(
                    elapsed_ms=(time.perf_counter() - t0) * 1000.0,
                    server_timing_ms=0.0,
                    analysis_status="error",
                    error=True,
                )
            raise

        raw = handle.read_raw_spectrum(lon, lat)
        ref_spectrum = ctx.ref_spectrum

        if not raw.covered or raw.row is None or raw.col is None:
            elapsed = round((time.perf_counter() - t0) * 1000.0, 3)
            if self._metrics is not None:
                self._metrics.record_pixel_query(
                    elapsed_ms=elapsed,
                    server_timing_ms=elapsed,
                    analysis_status="outside_coverage",
                )
            return PixelResponse(
                scene_id=record.scene_id,
                sensor=record.sensor,
                acquired_at=record.acquired_at,
                ingested_at=record.ingested_at,
                lon=lon,
                lat=lat,
                row=None,
                col=None,
                crs=meta.crs,
                native_resolution=meta.native_resolutions_m,
                analysis_resolution=meta.analysis_resolution_m,
                covered=False,
                analysis_status="outside_coverage",
                rejection_reasons=[raw.reason or "OUTSIDE_SCENE_EXTENT"],
                quality_class=None,
                quality_label=None,
                samples=[],
                indices=PixelIndices(),
                severity=PixelSeverity(
                    score=None,
                    category="unknown",
                    contributing_factors=[],
                    uncertainty_note="Requested coordinate falls outside normalized scene extent.",
                ),
                reference=ref_spectrum,
                temporal_observations=[],
                config_version=self._engine.config_version,
                timing_ms=elapsed,
            )

        history: list[TemporalPixelObservation] = []
        temporal_sev: float | None = None
        temporal_cat: str | None = None
        hist_max_ndvi: float | None = None
        target_win_res: WindowScienceResult | None = None

        if include_history:
            (
                history,
                temporal_sev,
                temporal_cat,
                hist_max_ndvi,
                target_win_res,
            ) = self._collect_pixel_history(
                ctx=ctx,
                row=raw.row,
                col=raw.col,
            )

        px = (
            self._engine.pixel_result_from_window(target_win_res, raw)
            if target_win_res is not None
            else self._engine.analyze_pixel(
                handle,
                lon,
                lat,
                historical_max_ndvi=hist_max_ndvi,
            )
        )
        analysis_status = px.analysis_status
        reasons = px.rejection_reasons
        px_ndvi = px.ndvi
        px_ndre = px.ndre
        px_ndmi = px.ndmi
        px_ci = px.ci_red_edge
        px_bsi = px.bsi
        px_sam = px.sam_angle
        px_slope = px.red_edge_slope
        px_sev = px.severity_score
        px_cat = px.severity_category or "unknown"
        px_factors = px.contributing_factors or []

        samples_out = []
        for idx, s in enumerate(raw.samples):
            flags = ["good_wavelength" if s.good_wavelength else "bad_wavelength"]
            if idx < len(ctx.water_vapor_flags) and ctx.water_vapor_flags[idx]:
                flags.append("water_vapor_excluded")
            if s.reflectance is None:
                flags.append("nodata")
            samples_out.append(
                {
                    "band_id": s.band_id,
                    "wavelength_nm": round(s.wavelength_nm, 3),
                    "reflectance": _finite_or_none(s.reflectance),
                    "quality_flags": flags,
                }
            )

        if analysis_status != "ok":
            sev_score = None
            sev_cat = "unknown"
            factors = reasons
            uncertainty = (
                "Pixel excluded from stress classification due to quality/confounder mask; "
                "raw calibrated measurements preserved."
            )
        elif temporal_sev is not None and temporal_cat is not None:
            sev_score = temporal_sev
            sev_cat = temporal_cat
            factors = px_factors
            uncertainty = (
                "0-100 temporal severity derived from causal past observations; "
                "not a calibrated yield-loss probability."
            )
        else:
            sev_score = round(px_sev * 100.0, 2) if px_sev is not None else None
            sev_cat = px_cat
            factors = px_factors
            uncertainty = (
                "Instantaneous single-date indicator score (insufficient multi-date history "
                "for causal temporal baseline)."
            )

        elapsed = round((time.perf_counter() - t0) * 1000.0, 3)
        if self._metrics is not None:
            self._metrics.record_pixel_query(
                elapsed_ms=elapsed,
                server_timing_ms=elapsed,
                analysis_status=analysis_status,
            )
        return PixelResponse(
            scene_id=record.scene_id,
            sensor=record.sensor,
            acquired_at=record.acquired_at,
            ingested_at=record.ingested_at,
            lon=lon,
            lat=lat,
            row=raw.row,
            col=raw.col,
            crs=meta.crs,
            native_resolution=meta.native_resolutions_m,
            analysis_resolution=meta.analysis_resolution_m,
            covered=True,
            analysis_status=analysis_status,
            rejection_reasons=reasons,
            quality_class=raw.quality_class,
            quality_label=raw.quality_label,
            samples=samples_out,
            indices=PixelIndices(
                ndvi=_finite_or_none(px_ndvi),
                ndre=_finite_or_none(px_ndre),
                ndmi=_finite_or_none(px_ndmi),
                ci_red_edge=_finite_or_none(px_ci),
                bsi=_finite_or_none(px_bsi),
                sam_angle=_finite_or_none(px_sam),
                red_edge_slope=_finite_or_none(px_slope),
            ),
            severity=PixelSeverity(
                score=sev_score,
                category=sev_cat,
                contributing_factors=factors,
                uncertainty_note=uncertainty,
            ),
            reference=ref_spectrum,
            temporal_observations=history,
            config_version=self._engine.config_version,
            timing_ms=elapsed,
        )

    def compute_summary(
        self,
        scene_id: str,
        *,
        aoi: AOIInput | None = None,
    ) -> AnalysisSummaryResponse:
        t0 = time.perf_counter()
        record, meta, handle = self.load_ready_scene(scene_id)

        r0, c0, win_h, win_w = 0, 0, meta.height, meta.width
        if aoi is not None:
            min_lon, min_lat, max_lon, max_lat = aoi.to_bbox()
            crs_obj = CRS.from_user_input(meta.crs)
            tr = Affine(*meta.transform)
            transformer = pyproj.Transformer.from_crs("EPSG:4326", crs_obj, always_xy=True)
            xs, ys = transformer.transform(
                [min_lon, max_lon, min_lon, max_lon],
                [min_lat, min_lat, max_lat, max_lat],
            )
            c_min_f, r_max_f = ~tr @ (min(xs), min(ys))
            c_max_f, r_min_f = ~tr @ (max(xs), max(ys))
            r0 = max(0, int(math.floor(min(r_min_f, r_max_f))))
            c0 = max(0, int(math.floor(min(c_min_f, c_max_f))))
            r1 = min(meta.height, int(math.ceil(max(r_min_f, r_max_f))))
            c1 = min(meta.width, int(math.ceil(max(c_min_f, c_max_f))))
            if r1 <= r0 or c1 <= c0:
                raise ProviderError(
                    "Requested AOI does not overlap normalized scene bounds.",
                    error_code="NO_PIXEL_OVERLAP",
                    retryable=False,
                )
            win_h = r1 - r0
            win_w = c1 - c0

        win_res = self._engine.analyze_window(
            handle,
            r0,
            c0,
            win_h,
            win_w,
            max_memory_budget_mb=self._settings.max_memory_budget_mb,
        )
        total_px = win_h * win_w
        valid_px = int(win_res.masks.valid_observation_mask.sum())
        eligible_px = int(win_res.masks.eligible_mask.sum())
        excluded_px = total_px - eligible_px

        px_area_ha = (meta.analysis_resolution_m ** 2) / 10000.0
        cat_counts = win_res.severity.category_counts
        potential_stress_px = (
            cat_counts.get("mild", 0)
            + cat_counts.get("moderate", 0)
            + cat_counts.get("severe", 0)
        )
        severe_px = cat_counts.get("severe", 0)

        # Ensure lonlat_to_rowcol stays referenced cleanly for coordinate helpers
        _ = lonlat_to_rowcol

        elapsed = round((time.perf_counter() - t0) * 1000.0, 3)
        return AnalysisSummaryResponse(
            scene_id=record.scene_id,
            sensor=record.sensor,
            acquired_at=record.acquired_at,
            analysis_resolution_m=meta.analysis_resolution_m,
            total_pixels=total_px,
            valid_observation_pixels=valid_px,
            eligible_pixels=eligible_px,
            excluded_pixels=excluded_px,
            analyzed_area_ha=round(eligible_px * px_area_ha, 3),
            potential_stress_area_ha=round(potential_stress_px * px_area_ha, 3),
            severe_stress_area_ha=round(severe_px * px_area_ha, 3),
            usable_coverage_pct=round((valid_px / max(1, total_px)) * 100.0, 2),
            eligible_coverage_pct=round((eligible_px / max(1, total_px)) * 100.0, 2),
            severity_counts=cat_counts,
            exclusion_reason_counts=win_res.masks.reason_counts,
            naive_baseline_flagged_pixels=int(win_res.naive_baseline_flagged.sum()),
            config_version=self._engine.config_version,
            timing_ms=elapsed,
        )
