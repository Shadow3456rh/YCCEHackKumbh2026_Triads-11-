"""Pydantic schemas for health and readiness endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class SourceStatus(BaseModel):
    """Honest satellite source catalog/integration status."""

    id: Literal["sentinel-2-l2a", "nasa-emit-l2a", "landsat-c2-l2"]
    label: str
    collection: str
    status: Literal["phase_01_pending", "not_configured", "available", "unavailable"]
    detail: str
    last_checked_at: datetime | None = None


class HealthResponse(BaseModel):
    """Process health response for GET /healthz."""

    status: Literal["ok"]
    service: str
    version: str
    pipeline_version: str
    timestamp: datetime
    uptime_seconds: float = Field(ge=0.0)
    data_dir_exists: bool
    credentials_configured: dict[str, bool]
    sources: list[SourceStatus]


class ReadinessResponse(BaseModel):
    """Scene and local dataset readiness response for GET /readyz."""

    status: Literal["ready_empty", "ready", "degraded"]
    data_dir_exists: bool
    ready_scenes_count: int = Field(ge=0)
    detail: str
    timestamp: datetime
