"""Typed Pydantic schemas for cloud mask summary, ML stress prediction, and field clustering."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.scenes import AOIInput, SensorType

RiskLevel = Literal["low", "watch", "elevated", "critical"]


class SceneIntelligenceRequest(BaseModel):
    """Request cloud masking summary, ML risk estimation, and field-level clustering."""

    scene_id: str = Field(min_length=3, max_length=300)
    aoi: AOIInput | None = None
    max_clusters: int = Field(default=5, ge=2, le=8)
    seed: int = Field(default=42, ge=0, le=999999)


class CloudMaskSummary(BaseModel):
    """Transparent breakdown of satellite QA cloud, shadow, and confounder masking."""

    total_pixels: int = Field(ge=0)
    clear_sky_pixels: int = Field(ge=0)
    eligible_crop_pixels: int = Field(ge=0)
    cloud_pixels: int = Field(ge=0)
    shadow_pixels: int = Field(ge=0)
    water_snow_pixels: int = Field(ge=0)
    soil_roof_pixels: int = Field(ge=0)
    nodata_or_invalid_pixels: int = Field(ge=0)
    clear_sky_pct: float = Field(ge=0.0, le=100.0)
    cloud_masked_pct: float = Field(ge=0.0, le=100.0)
    shadow_masked_pct: float = Field(ge=0.0, le=100.0)
    other_excluded_pct: float = Field(ge=0.0, le=100.0)
    mask_layer_used: str
    summary_label: str


class MLFeatureWeight(BaseModel):
    """Plain-English importance of a measured spectral feature inside the scene ML model."""

    feature_id: str
    label: str
    importance_pct: float = Field(ge=0.0, le=100.0)
    healthy_core_mean: float | None = None
    stressed_mean: float | None = None


class MLModelMetadata(BaseModel):
    """Honest provenance for the scene-adaptive ML risk & anomaly estimator."""

    model_name: str
    model_version: str
    algorithm: str
    training_mode: Literal["scene_adaptive_unsupervised_provisional"] = (
        "scene_adaptive_unsupervised_provisional"
    )
    validation_status: Literal["unvalidated_no_ground_truth_labels"] = (
        "unvalidated_no_ground_truth_labels"
    )
    seed: int
    reference_core_pixels: int = Field(ge=0)
    evaluated_pixels: int = Field(ge=0)
    cluster_count: int = Field(ge=0)
    silhouette_score: float | None = Field(default=None, ge=-1.0, le=1.0)
    feature_names: list[str]
    has_red_edge: bool


class FieldClusterZone(BaseModel):
    """Coherent spatial-spectral crop management cluster discovered by K-Means++."""

    zone_id: str
    rank: int = Field(ge=1)
    cluster_label: str
    risk_level: RiskLevel
    centroid_lon: float
    centroid_lat: float
    bbox_wgs84: tuple[float, float, float, float]
    pixel_count: int = Field(ge=1)
    area_ha: float = Field(ge=0.0)
    mean_health_score_0_100: float = Field(ge=0.0, le=100.0)
    mean_stress_0_100: float = Field(ge=0.0, le=100.0)
    ml_risk_score_0_100: float = Field(ge=0.0, le=100.0)
    anomaly_score_0_100: float = Field(ge=0.0, le=100.0)
    mean_ndvi: float | None = None
    mean_ndre: float | None = None
    mean_ndmi: float | None = None
    mean_sam_angle: float | None = None
    dominant_driver: str
    recommended_action: str


class SceneIntelligenceResponse(BaseModel):
    """Combined cloud masking stats, ML risk forecast, and spatial-spectral field clusters."""

    scene_id: str
    sensor: SensorType
    acquired_at: datetime
    analysis_resolution_m: float
    cloud_mask: CloudMaskSummary
    ml_model: MLModelMetadata
    predicted_risk_counts: dict[str, int]
    predicted_risk_area_ha: dict[str, float]
    at_risk_area_ha: float = Field(ge=0.0)
    anomaly_area_ha: float = Field(ge=0.0)
    healthy_core_area_ha: float = Field(ge=0.0)
    mean_ml_risk_0_100: float | None = Field(default=None, ge=0.0, le=100.0)
    feature_weights: list[MLFeatureWeight]
    clusters: list[FieldClusterZone]
    headline: str
    uncertainty_note: str
    timing_ms: float = Field(ge=0.0)
