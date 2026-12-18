"""Pydantic contracts for local orbital dataset manifests, import requests, and responses."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.scenes import AOIInput, SceneRecord, SensorType


class Sentinel2LocalManifest(BaseModel):
    """Explicit manifest schema for importing local Sentinel-2 L2A GeoTIFF/COG datasets."""

    sensor: Literal["sentinel2"] = "sentinel2"
    collection_id: str = "sentinel-2-l2a"
    source_item_id: str = Field(min_length=3, max_length=256)
    product: str = "S2MSI2A"
    version: str = "05.00"
    acquired_at: datetime
    crs: str | None = None
    bbox: tuple[float, float, float, float] | None = None
    footprint_geojson: dict[str, Any] | None = None
    bands: dict[str, str]
    wavelengths_nm: dict[str, float] | None = None
    scale: float = 0.0001
    offset: float = -0.1
    nodata: float | int | None = 0
    cloud_cover_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    is_derived_crop: bool = False
    provenance_url: str | None = None


class EmitLocalManifest(BaseModel):
    """Explicit manifest schema for importing local NASA EMIT L2A NetCDF datasets."""

    sensor: Literal["emit"] = "emit"
    collection_id: str = "C2408750690-LPCLOUD"
    source_item_id: str | None = None
    product: str = "EMITL2ARFL"
    version: str = "001"
    acquired_at: datetime | None = None
    reflectance_file: str = Field(min_length=1)
    mask_file: str | None = None
    is_derived_crop: bool = False
    provenance_url: str | None = None


class LocalImportRequest(BaseModel):
    """Request payload for POST /api/v1/ingestion/import."""

    input_path: str = Field(min_length=1, max_length=1024)
    sensor: SensorType | None = None
    aoi: AOIInput | None = None


class LocalImportResponse(BaseModel):
    """Response payload for local dataset ingestion."""

    scene: SceneRecord
    created: bool
    validation_warnings: list[str] = Field(default_factory=list)
