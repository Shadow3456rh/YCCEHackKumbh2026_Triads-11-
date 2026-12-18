"""Canonical scene, AOI, asset, and search Pydantic schemas."""

from __future__ import annotations

import math
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator
from shapely.geometry import box, shape

SensorType = Literal["sentinel2", "emit", "landsat"]
SearchSensorFilter = Literal["sentinel2", "emit", "landsat", "all"]
SceneAvailabilityStatus = Literal[
    "discovered",
    "fetched_raw",
    "partial_coverage",
    "unavailable",
    "error",
]


def _validate_lon_lat(lon: float, lat: float) -> None:
    if not (math.isfinite(lon) and math.isfinite(lat)):
        raise ValueError("Coordinates must be finite numbers.")
    if not (-180.0 <= lon <= 180.0):
        raise ValueError(f"Longitude {lon} out of WGS84 range [-180, 180].")
    if not (-90.0 <= lat <= 90.0):
        raise ValueError(f"Latitude {lat} out of WGS84 range [-90, 90].")


def _extract_coords(coords: Any) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    if not isinstance(coords, list):
        raise ValueError("GeoJSON coordinates must be a list.")
    if (
        len(coords) >= 2
        and isinstance(coords[0], int | float)
        and isinstance(coords[1], int | float)
    ):
        lon = float(coords[0])
        lat = float(coords[1])
        _validate_lon_lat(lon, lat)
        points.append((lon, lat))
        return points
    for item in coords:
        points.extend(_extract_coords(item))
    return points


class AOIInput(BaseModel):
    """WGS84 bounding box [min_lon, min_lat, max_lon, max_lat] or GeoJSON Polygon/MultiPolygon."""

    bbox: tuple[float, float, float, float] | None = None
    geometry: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _validate_aoi(self) -> AOIInput:
        if (self.bbox is None) == (self.geometry is None):
            raise ValueError("Provide exactly one of 'bbox' or 'geometry'.")

        if self.bbox is not None:
            min_lon, min_lat, max_lon, max_lat = self.bbox
            _validate_lon_lat(min_lon, min_lat)
            _validate_lon_lat(max_lon, max_lat)
            if min_lon >= max_lon or min_lat >= max_lat:
                raise ValueError(
                    "Invalid bbox ordering: expected min_lon < max_lon and min_lat < max_lat."
                )
            if (max_lon - min_lon) > 5.0 or (max_lat - min_lat) > 5.0:
                raise ValueError("AOI bbox span exceeds maximum resource limit of 5.0 degrees.")
            geom = box(min_lon, min_lat, max_lon, max_lat)
        else:
            assert self.geometry is not None
            geom_type = self.geometry.get("type")
            if geom_type not in {"Polygon", "MultiPolygon"}:
                raise ValueError("GeoJSON geometry type must be 'Polygon' or 'MultiPolygon'.")
            pts = _extract_coords(self.geometry.get("coordinates"))
            if len(pts) < 4:
                raise ValueError("GeoJSON polygon must contain at least 4 vertices.")
            try:
                geom = shape(self.geometry)
            except Exception as exc:
                raise ValueError(f"Invalid GeoJSON geometry: {exc}") from exc
            if geom.is_empty or not geom.is_valid or geom.area <= 0.0:
                raise ValueError("GeoJSON AOI geometry must be valid and non-empty.")
            min_lon, min_lat, max_lon, max_lat = geom.bounds
            if (max_lon - min_lon) > 5.0 or (max_lat - min_lat) > 5.0:
                raise ValueError(
                    "AOI geometry bounds exceed maximum resource limit of 5.0 degrees."
                )

        return self

    def to_bbox(self) -> tuple[float, float, float, float]:
        """Return normalized WGS84 [min_lon, min_lat, max_lon, max_lat]."""
        if self.bbox is not None:
            return self.bbox
        assert self.geometry is not None
        min_lon, min_lat, max_lon, max_lat = shape(self.geometry).bounds
        return (float(min_lon), float(min_lat), float(max_lon), float(max_lat))

    def to_geojson(self) -> dict[str, Any]:
        """Return a GeoJSON Polygon/MultiPolygon mapping."""
        if self.geometry is not None:
            return self.geometry
        assert self.bbox is not None
        min_lon, min_lat, max_lon, max_lat = self.bbox
        return {
            "type": "Polygon",
            "coordinates": [
                [
                    [min_lon, min_lat],
                    [max_lon, min_lat],
                    [max_lon, max_lat],
                    [min_lon, max_lat],
                    [min_lon, min_lat],
                ]
            ],
        }


class SceneSearchRequest(BaseModel):
    """Live catalog search request bounded by AOI, date window, and pagination."""

    sensor: SearchSensorFilter = "all"
    aoi: AOIInput
    start_date: date
    end_date: date
    max_cloud_cover: float | None = Field(default=None, ge=0.0, le=100.0)
    limit: int = Field(default=20, ge=1, le=100)
    page_token: str | None = None

    @model_validator(mode="after")
    def _validate_dates(self) -> SceneSearchRequest:
        if self.start_date > self.end_date:
            raise ValueError("start_date must be on or before end_date.")
        if (self.end_date - self.start_date).days > 730:
            raise ValueError("Search date window cannot exceed 730 days.")
        if self.page_token is not None:
            try:
                offset = int(self.page_token)
                if offset < 0:
                    raise ValueError
            except ValueError as exc:
                raise ValueError("page_token must be a non-negative integer offset.") from exc
        return self


class AssetReference(BaseModel):
    """Metadata for a single spectral band or quality asset (without signed query tokens)."""

    band_id: str
    asset_key: str
    href_sanitized: str
    media_type: str | None = None
    native_resolution_m: float | None = None
    local_path: str | None = None
    present: bool = False
    sha256: str | None = None
    size_bytes: int | None = None
    nodata: float | int | None = None
    width: int | None = None
    height: int | None = None
    crs: str | None = None


class SceneRecord(BaseModel):
    """Canonical satellite scene record shared by live catalog search and local imports."""

    scene_id: str
    sensor: SensorType
    product: str
    version: str
    source_item_id: str
    collection_id: str
    acquisition_mode: Literal["live", "local"] = "live"
    acquired_at: datetime
    ingested_at: datetime
    footprint_geojson: dict[str, Any]
    bbox: tuple[float, float, float, float]
    crs: str | None = None
    cloud_cover_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    aoi_coverage_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    fully_covers_aoi: bool | None = None
    native_resolutions: dict[str, float] = Field(default_factory=dict)
    bands: list[str] = Field(default_factory=list)
    assets: list[AssetReference] = Field(default_factory=list)
    local_artifact_ids: list[str] = Field(default_factory=list)
    manifest_path: str | None = None
    status: SceneAvailabilityStatus = "discovered"
    quality_warnings: list[str] = Field(default_factory=list)
    is_derived_crop: bool = False
    provenance_source: str | None = None
    scale_offset: dict[str, dict[str, float]] = Field(default_factory=dict)
    is_prepared: bool = False
    pipeline_version: str


class ProviderSearchStatus(BaseModel):
    """Honest status of an individual satellite catalog search."""

    sensor: SensorType
    collection_id: str
    status: Literal["ok", "empty", "credentials_missing", "provider_unavailable", "error"]
    error_code: str | None = None
    message: str
    checked_at: datetime


class SceneSearchResponse(BaseModel):
    """Combined catalog search response across requested sensors."""

    items: list[SceneRecord]
    total_returned: int = Field(ge=0)
    next_page_token: str | None = None
    provider_statuses: list[ProviderSearchStatus]
    checked_at: datetime


class SceneListResponse(BaseModel):
    """Response for GET /api/v1/scenes."""

    items: list[SceneRecord]
    total: int = Field(ge=0)
