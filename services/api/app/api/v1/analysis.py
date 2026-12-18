"""Zonal and scene-level agricultural stress summary endpoint."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.providers.base import ProviderError
from app.schemas.runtime import AnalysisSummaryRequest, AnalysisSummaryResponse

router = APIRouter(prefix="/analysis", tags=["analysis"])


@router.post("/summary", response_model=AnalysisSummaryResponse)
def post_analysis_summary(
    payload: AnalysisSummaryRequest,
    request: Request,
) -> AnalysisSummaryResponse:
    """Compute area totals, usable coverage, and exclusion counts from a normalized scene."""
    runtime_service = request.app.state.runtime_service
    try:
        return runtime_service.compute_summary(payload.scene_id, aoi=payload.aoi)
    except ProviderError as exc:
        if exc.error_code == "SCENE_NOT_FOUND":
            code = 404
        elif exc.error_code == "SCENE_NOT_PREPARED":
            code = 409
        elif exc.error_code == "LOCAL_ARTIFACT_MISSING":
            code = 503
        else:
            code = 422
        raise HTTPException(
            status_code=code,
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc
