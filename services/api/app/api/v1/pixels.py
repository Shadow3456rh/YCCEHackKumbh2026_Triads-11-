"""Runtime single-pixel spectral microscope endpoint."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request

from app.providers.base import ProviderError
from app.schemas.runtime import PixelResponse

router = APIRouter(tags=["pixel"])


def _http_status_for_error(code: str) -> int:
    if code == "SCENE_NOT_FOUND":
        return 404
    if code == "SCENE_NOT_PREPARED":
        return 409
    if code == "LOCAL_ARTIFACT_MISSING":
        return 503
    return 422


@router.get("/pixel", response_model=PixelResponse)
def get_pixel_spectrum(
    request: Request,
    scene_id: Annotated[str, Query(min_length=3, max_length=300)],
    lon: Annotated[float, Query(ge=-180.0, le=180.0)],
    lat: Annotated[float, Query(ge=-90.0, le=90.0)],
    include_history: Annotated[bool, Query()] = True,
) -> PixelResponse:
    """Return measured spectrum, quality flags, indices, severity, reference, and history."""
    runtime_service = request.app.state.runtime_service
    try:
        return runtime_service.query_pixel(
            scene_id=scene_id,
            lon=lon,
            lat=lat,
            include_history=include_history,
        )
    except ProviderError as exc:
        raise HTTPException(
            status_code=_http_status_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc
