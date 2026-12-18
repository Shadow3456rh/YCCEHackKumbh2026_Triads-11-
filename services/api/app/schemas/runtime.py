"""Typed runtime OpenAPI schemas for pixel queries, georeferenced tiles, and AOI summary."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.scenes import AOIInput, SensorType

TileLayerType = Literal["rgb", "stress", "quality", "ndvi", "cloud_mask"]


class PixelSample(BaseModel):
    """Single measured band sample for a pixel (explicit null when unavailable)."""

    band_id: str
    wavelength_nm: float
    reflectance: float | None = None
    quality_flags: list[str] = Field(default_factory=list)


class PixelIndices(BaseModel):
    """Calibrated spectral vegetation and soil indicators (explicit null when excluded/invalid)."""

    ndvi: float | None = None
    ndre: float | None = None
    ndmi: float | None = None
    ci_red_edge: float | None = None
    bsi: float | None = None
    sam_angle: float | None = None
    red_edge_slope: float | None = None


class PixelSeverity(BaseModel):
    """Explainable 0-100 agricultural stress severity or unknown state."""

    score: float | None = Field(default=None, ge=0.0, le=100.0)
    scale: Literal["0-100"] = "0-100"
    category: str | None = None
    contributing_factors: list[str] = Field(default_factory=list)
    uncertainty_note: str


class PixelReferenceSpectrum(BaseModel):
    """Healthy vegetation reference spectrum matched to the active sensor and valid bands."""

    source: str
    wavelengths_nm: list[float]
    reflectance: list[float]


class TemporalPixelObservation(BaseModel):
    """Single real historical observation for the queried pixel location."""

    scene_id: str
    acquired_at: datetime
    valid_observation: bool
    ndvi: float | None = None
    ndre: float | None = None
    ndmi: float | None = None
    sam_angle: float | None = None
    severity_0_100: float | None = None
    rejection_reasons: list[str] = Field(default_factory=list)


class PixelResponse(BaseModel):
    """Combined ready-scene pixel spectrum, quality flags, indices, reference, and history."""

    scene_id: str
    sensor: SensorType
    acquired_at: datetime
    ingested_at: datetime
    lon: float
    lat: float
    row: int | None = None
    col: int | None = None
    crs: str
    native_resolution: dict[str, float] = Field(default_factory=dict)
    analysis_resolution: float
    covered: bool
    analysis_status: Literal["ok", "excluded", "unknown", "outside_coverage"]
    rejection_reasons: list[str] = Field(default_factory=list)
    quality_class: int | None = None
    quality_label: str | None = None
    samples: list[PixelSample] = Field(default_factory=list)
    indices: PixelIndices
    severity: PixelSeverity
    reference: PixelReferenceSpectrum | None = None
    temporal_observations: list[TemporalPixelObservation] = Field(default_factory=list)
    config_version: str
    timing_ms: float = Field(ge=0.0)


class LegendEntry(BaseModel):
    """Discrete legend swatch and meaning for a raster map layer."""

    label: str
    color_hex: str
    description: str


class TileLayerInfo(BaseModel):
    """Metadata and URL template for a single georeferenced tile layer."""

    layer: TileLayerType
    label: str
    tile_url_template: str
    legend: list[LegendEntry]


class SceneTileMetadataResponse(BaseModel):
    """Bounds, zoom limits, freshness, and layer legends for a normalized scene."""

    scene_id: str
    sensor: SensorType
    acquired_at: datetime
    crs: str
    bbox_wgs84: tuple[float, float, float, float]
    min_zoom: int
    max_zoom: int
    tile_size: int = 256
    pipeline_version: str
    config_version: str
    layers: list[TileLayerInfo]


class AnalysisSummaryRequest(BaseModel):
    """Request for zonal agricultural stress summary over a normalized scene."""

    scene_id: str
    aoi: AOIInput | None = None


class SuperpixelStatsResponse(BaseModel):
    """Metadata describing the SLIC multi-spectral superpixel segmentation for a scene."""

    scene_id: str
    algorithm: str = "SLIC Multi-Spectral Superpixel"
    step_px: int = Field(ge=1)
    compactness: float = Field(gt=0.0)
    superpixel_count: int = Field(ge=0)
    eligible_pixels: int = Field(ge=0)
    mean_pixels_per_superpixel: float = Field(ge=0.0)
    reduction_ratio: float = Field(ge=0.0)
    timing_ms: float = Field(ge=0.0)


class AnalysisSummaryResponse(BaseModel):
    """Area totals and explicit pixel/coverage denominators computed from real scene arrays."""

    scene_id: str
    sensor: SensorType
    acquired_at: datetime
    analysis_resolution_m: float
    total_pixels: int = Field(ge=0)
    valid_observation_pixels: int = Field(ge=0)
    eligible_pixels: int = Field(ge=0)
    excluded_pixels: int = Field(ge=0)
    analyzed_area_ha: float = Field(ge=0.0)
    potential_stress_area_ha: float = Field(ge=0.0)
    severe_stress_area_ha: float = Field(ge=0.0)
    usable_coverage_pct: float = Field(ge=0.0, le=100.0)
    eligible_coverage_pct: float = Field(ge=0.0, le=100.0)
    severity_counts: dict[str, int]
    exclusion_reason_counts: dict[str, int]
    naive_baseline_flagged_pixels: int = Field(ge=0)
    config_version: str
    timing_ms: float = Field(ge=0.0)
