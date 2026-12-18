"""Typed Pydantic schemas for Phase 08 district/AOI impact intelligence reports and exports."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.scenes import AOIInput, SensorType

ScopeType = Literal["user_aoi", "farm_polygon", "verified_district"]
ExportFormat = Literal["pdf", "csv", "json"]


class ReportRequest(BaseModel):
    """Request to aggregate computed spectral stress intelligence over an AOI or district."""

    scene_id: str = Field(min_length=3, max_length=300)
    aoi: AOIInput | None = None
    scope_type: ScopeType = "user_aoi"
    scope_name: str = Field(default="Selected Analysis AOI", min_length=1, max_length=200)
    boundary_source: str | None = Field(default=None, max_length=300)
    comparison_scene_id: str | None = Field(default=None, max_length=300)
    top_k_zones: int = Field(default=5, ge=1, le=20)
    use_llm_wording: bool = False

    @model_validator(mode="after")
    def _validate_scope_metadata(self) -> ReportRequest:
        if self.scope_type == "verified_district":
            if not (self.boundary_source and self.boundary_source.strip()):
                raise ValueError(
                    "verified_district scope requires an explicit verified 'boundary_source'. "
                    "Use 'user_aoi' or 'farm_polygon' for unverified user geometries."
                )
        return self


class AreaBreakdown(BaseModel):
    """Exact area accounting and explicit pixel/coverage denominators without double-counting."""

    total_region_area_ha: float = Field(ge=0.0)
    observed_area_ha: float = Field(ge=0.0)
    valid_observation_area_ha: float = Field(ge=0.0)
    analyzed_agricultural_area_ha: float = Field(ge=0.0)
    excluded_or_unknown_area_ha: float = Field(ge=0.0)
    unobserved_outside_scene_area_ha: float = Field(ge=0.0)
    healthy_area_ha: float = Field(ge=0.0)
    mild_stress_area_ha: float = Field(ge=0.0)
    moderate_stress_area_ha: float = Field(ge=0.0)
    severe_stress_area_ha: float = Field(ge=0.0)
    total_potential_stress_area_ha: float = Field(ge=0.0)
    total_clipped_pixels: int = Field(ge=0)
    valid_observation_pixels: int = Field(ge=0)
    eligible_pixels: int = Field(ge=0)
    excluded_pixels: int = Field(ge=0)
    usable_coverage_pct_of_observed: float = Field(ge=0.0, le=100.0)
    eligible_coverage_pct_of_observed: float = Field(ge=0.0, le=100.0)
    potential_stress_pct_of_eligible: float = Field(ge=0.0, le=100.0)
    severe_stress_pct_of_eligible: float = Field(ge=0.0, le=100.0)
    pixel_area_ha: float = Field(gt=0.0)
    area_calculation_method: str
    reconciliation_ok: bool


class PriorityInspectionZone(BaseModel):
    """Dynamically derived spatial stress hotspot (never hardcoded pins)."""

    zone_id: str
    rank: int = Field(ge=1)
    centroid_lon: float
    centroid_lat: float
    bbox_wgs84: tuple[float, float, float, float]
    pixel_count: int = Field(ge=1)
    area_ha: float = Field(gt=0.0)
    mean_severity_0_100: float = Field(ge=0.0, le=100.0)
    max_severity_0_100: float = Field(ge=0.0, le=100.0)
    severity_category: str
    mean_ndvi: float | None = None
    mean_ndre: float | None = None
    mean_ndmi: float | None = None
    contributing_indicators: list[str]
    recommended_action: str


class DateToDateDelta(BaseModel):
    """Matched-extent change summary between two co-registered same-sensor observations."""

    baseline_scene_id: str
    baseline_acquired_at: datetime
    target_scene_id: str
    target_acquired_at: datetime
    days_between: int = Field(ge=0)
    common_eligible_pixels: int = Field(ge=0)
    mean_delta_ndvi: float | None = None
    mean_delta_ndre: float | None = None
    mean_delta_ndmi: float | None = None
    mean_delta_severity_0_100: float | None = None
    note: str


class ReportProvenance(BaseModel):
    """Full satellite, wavelength, cadence, and configuration provenance."""

    scene_id: str
    source_item_id: str
    collection_id: str
    sensor: SensorType
    product: str
    version: str
    acquisition_mode: Literal["live", "local"]
    acquired_at: datetime
    ingested_at: datetime
    last_updated_at: datetime
    crs: str
    analysis_resolution_m: float
    native_resolutions_m: dict[str, float]
    wavelength_range_nm: tuple[float, float]
    band_count: int
    pipeline_version: str
    config_version: str
    generator_mode: Literal["deterministic_offline", "llm_wording_assisted"] = (
        "deterministic_offline"
    )


class DistrictReportResponse(BaseModel):
    """Structured agricultural intelligence brief for UI preview and exports."""

    report_id: str
    generated_at: datetime
    scope_type: ScopeType
    scope_name: str
    boundary_source: str | None = None
    aoi_bbox_wgs84: tuple[float, float, float, float]
    partial_scene_overlap: bool
    area_breakdown: AreaBreakdown
    severity_counts: dict[str, int]
    exclusion_reason_counts: dict[str, int]
    naive_baseline_flagged_pixels: int = Field(ge=0)
    temporal_delta: DateToDateDelta | None = None
    priority_zones: list[PriorityInspectionZone]
    provenance: ReportProvenance
    headline_summary: str
    field_verification_guidance: list[str]
    scientific_caveats: list[str]
    timing_ms: float = Field(ge=0.0)
