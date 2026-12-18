"""Scene discovery and registry query endpoints."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.schemas.scenes import (
    SceneListResponse,
    SceneRecord,
    SceneSearchRequest,
    SceneSearchResponse,
    SensorType,
)

router = APIRouter(prefix="/scenes", tags=["scenes"])


@router.post("/search", response_model=SceneSearchResponse)
def search_scenes(payload: SceneSearchRequest, request: Request) -> SceneSearchResponse:
    """Search live Sentinel-2 and/or NASA EMIT catalogs for an AOI and date range."""
    job_manager = request.app.state.job_manager
    return job_manager.search_catalog(payload)


@router.get("", response_model=SceneListResponse)
def list_scenes(
    request: Request,
    sensor: Annotated[SensorType | None, Query()] = None,
    acquisition_mode: Annotated[Literal["live", "local"] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> SceneListResponse:
    """List discovered and ingested scenes persisted in the local registry."""
    registry = request.app.state.registry
    items, total = registry.list_scenes(
        sensor=sensor,
        acquisition_mode=acquisition_mode,
        limit=limit,
        offset=offset,
    )
    return SceneListResponse(items=items, total=total)


@router.get("/{scene_id:path}", response_model=SceneRecord)
def get_scene(scene_id: str, request: Request) -> SceneRecord:
    """Fetch canonical metadata and provenance for a registered scene."""
    registry = request.app.state.registry
    record = registry.get_scene(scene_id)
    if record is None:
        raise HTTPException(status_code=404, detail=f"Scene '{scene_id}' not found in registry.")
    return record
