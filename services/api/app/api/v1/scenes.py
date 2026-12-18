"""Scene discovery and registry query endpoints."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request

from app.providers.base import ProviderError
from app.schemas.cubes import NormalizedCubeMetadata, PrepareSceneRequest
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
    cube_store = request.app.state.cube_store
    settings = request.app.state.settings
    items, total = registry.list_scenes(
        sensor=sensor,
        acquisition_mode=acquisition_mode,
        limit=limit,
        offset=offset,
    )
    enriched: list[SceneRecord] = []
    for item in items:
        prepared = (
            cube_store.load_metadata(
                item.sensor,
                item.scene_id,
                settings.pipeline_version,
            )
            is not None
        )
        enriched.append(item.model_copy(update={"is_prepared": prepared}))
    return SceneListResponse(items=enriched, total=total)


@router.post("/{scene_id:path}/prepare", response_model=NormalizedCubeMetadata)
def prepare_scene(
    scene_id: str,
    request: Request,
    payload: PrepareSceneRequest | None = None,
) -> NormalizedCubeMetadata:
    """Normalize a registered live or local scene into an aligned reflectance cube."""
    normalizer = request.app.state.normalizer
    req = payload or PrepareSceneRequest()
    try:
        return normalizer.normalize_scene(scene_id, aoi=req.aoi, force=req.force)
    except ProviderError as exc:
        status_code = 404 if exc.error_code == "SCENE_NOT_FOUND" else 422
        raise HTTPException(
            status_code=status_code,
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc


@router.get("/{scene_id:path}", response_model=SceneRecord)
def get_scene(scene_id: str, request: Request) -> SceneRecord:
    """Fetch canonical metadata and provenance for a registered scene."""
    registry = request.app.state.registry
    cube_store = request.app.state.cube_store
    settings = request.app.state.settings
    record = registry.get_scene(scene_id)
    if record is None:
        raise HTTPException(status_code=404, detail=f"Scene '{scene_id}' not found in registry.")
    prepared = (
        cube_store.load_metadata(
            record.sensor,
            record.scene_id,
            settings.pipeline_version,
        )
        is not None
    )
    return record.model_copy(update={"is_prepared": prepared})
