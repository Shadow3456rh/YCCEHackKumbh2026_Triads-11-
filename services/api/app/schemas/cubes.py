"""Pydantic schemas for normalized sensor cubes and raw measured pixel access."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.scenes import AOIInput, SensorType


class PrepareSceneRequest(BaseModel):
    """Optional parameters for normalizing a registered scene into a local analysis cube."""

    aoi: AOIInput | None = None
    force: bool = False


class NormalizedCubeMetadata(BaseModel):
    """Metadata and storage contract for a normalized sensor-specific reflectance cube."""

    scene_id: str
    sensor: SensorType
    product: str
    version: str
    acquired_at: datetime
    normalized_at: datetime
    pipeline_version: str
    crs: str
    transform: tuple[float, float, float, float, float, float]
    width: int = Field(ge=1)
    height: int = Field(ge=1)
    band_count: int = Field(ge=1)
    analysis_resolution_m: float = Field(gt=0.0)
    native_resolutions_m: dict[str, float] = Field(default_factory=dict)
    bands: list[str]
    wavelengths_nm: list[float]
    good_wavelengths: list[bool]
    scale_offset_applied: dict[str, dict[str, float]] = Field(default_factory=dict)
    nodata_value: str = "NaN"
    bbox_wgs84: tuple[float, float, float, float]
    partial_coverage: bool = False
    quality_layer: Literal["SCL", "EMIT_GLT_MASK"]
    reflectance_mmap_path: str
    quality_tif_path: str
    cube_meta_path: str
    reflectance_sha256: str
    quality_sha256: str
    quality_warnings: list[str] = Field(default_factory=list)


class RawSpectrumSample(BaseModel):
    """Calibrated measured reflectance value for one spectral band before masking."""

    band_id: str
    wavelength_nm: float
    reflectance: float | None = None
    good_wavelength: bool = True


class RawPixelSpectrumResult(BaseModel):
    """Raw calibrated pixel spectrum and quality metadata returned by CubeStore."""

    scene_id: str
    sensor: SensorType
    acquired_at: datetime
    lon: float
    lat: float
    covered: bool
    row: int | None = None
    col: int | None = None
    crs: str
    analysis_resolution_m: float
    quality_class: int | None = None
    quality_label: str | None = None
    valid_data: bool = False
    samples: list[RawSpectrumSample] = Field(default_factory=list)
    reason: str | None = None
