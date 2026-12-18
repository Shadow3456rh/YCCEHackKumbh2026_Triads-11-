"""Georeferenced WebMercator PNG tile and layer metadata endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Request, Response

from app.providers.base import ProviderError
from app.schemas.runtime import SceneTileMetadataResponse, TileLayerType

router = APIRouter(prefix="/tiles", tags=["tiles"])


def _http_status_for_error(code: str) -> int:
    if code == "SCENE_NOT_FOUND":
        return 404
    if code == "SCENE_NOT_PREPARED":
        return 409
    if code == "LOCAL_ARTIFACT_MISSING":
        return 503
    return 422


@router.get("/{scene_id}/metadata", response_model=SceneTileMetadataResponse)
def get_tile_metadata(
    scene_id: Annotated[str, Path(min_length=3, max_length=300)],
    request: Request,
) -> SceneTileMetadataResponse:
    """Return scene bounds, zoom limits, layer templates, and legends."""
    tile_service = request.app.state.tile_service
    try:
        return tile_service.get_metadata(scene_id)
    except ProviderError as exc:
        raise HTTPException(
            status_code=_http_status_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc


@router.get(
    "/{scene_id}/{layer}/{z}/{x}/{y}.png",
    responses={200: {"content": {"image/png": {}}}},
)
def get_raster_tile(
    scene_id: Annotated[str, Path(min_length=3, max_length=300)],
    layer: TileLayerType,
    z: Annotated[int, Path(ge=0, le=18)],
    x: Annotated[int, Path(ge=0)],
    y: Annotated[int, Path(ge=0)],
    request: Request,
) -> Response:
    """Serve a 256x256 RGBA PNG tile for the requested scene and computed layer."""
    max_tile = (1 << z) - 1
    if x > max_tile or y > max_tile:
        raise HTTPException(
            status_code=422,
            detail={
                "error_code": "TILE_OUT_OF_RANGE",
                "message": f"Tile ({z}/{x}/{y}) out of range for WebMercatorQuad.",
            },
        )

    tile_service = request.app.state.tile_service
    try:
        png_bytes = tile_service.render_tile(scene_id, layer, z, x, y)
    except ProviderError as exc:
        raise HTTPException(
            status_code=_http_status_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=300"},
    )
