"""Pydantic schemas for asynchronous fetch and background refresh jobs."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.scenes import AOIInput, SearchSensorFilter, SensorType

JobState = Literal["queued", "running", "ready", "error", "no-new-data"]
JobType = Literal["fetch", "refresh"]


class FetchRequest(BaseModel):
    """Request to fetch bounded AOI data for a specific satellite source item."""

    sensor: SensorType
    source_item_id: str = Field(min_length=3, max_length=256)
    aoi: AOIInput
    collection_id: str | None = None
    bands: list[str] | None = None


class RefreshRequest(BaseModel):
    """Request to check one or more providers for newly published scenes over an AOI."""

    sensor: SearchSensorFilter = "all"
    aoi: AOIInput
    start_date: date
    end_date: date
    max_cloud_cover: float | None = Field(default=None, ge=0.0, le=100.0)
    limit: int = Field(default=20, ge=1, le=100)
    run_async: bool = False

    @model_validator(mode="after")
    def _validate_dates(self) -> RefreshRequest:
        if self.start_date > self.end_date:
            raise ValueError("start_date must be on or before end_date.")
        if (self.end_date - self.start_date).days > 730:
            raise ValueError("Refresh date window cannot exceed 730 days.")
        return self


class JobStatus(BaseModel):
    """Canonical job status contract."""

    job_id: str
    job_type: JobType
    state: JobState
    progress_if_known: float | None = Field(default=None, ge=0.0, le=1.0)
    message: str
    scene_id: str | None = None
    discovered_count: int = Field(default=0, ge=0)
    new_scenes_count: int = Field(default=0, ge=0)
    created_at: datetime
    updated_at: datetime
    retryable: bool = False
    error_code: str | None = None
    manifest_path: str | None = None
