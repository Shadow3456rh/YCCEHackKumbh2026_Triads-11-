"""Zonal and scene-level agricultural stress summary, cloud mask, and ML clustering endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.providers.base import ProviderError
from app.schemas.intelligence import SceneIntelligenceRequest, SceneIntelligenceResponse
from app.schemas.runtime import AnalysisSummaryRequest, AnalysisSummaryResponse

router = APIRouter(prefix="/analysis", tags=["analysis"])


def _status_code_for_error(error_code: str) -> int:
    if error_code == "SCENE_NOT_FOUND":
        return 404
    if error_code == "SCENE_NOT_PREPARED":
        return 409
    if error_code == "LOCAL_ARTIFACT_MISSING":
        return 503
    return 422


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
        raise HTTPException(
            status_code=_status_code_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc


@router.post("/intelligence", response_model=SceneIntelligenceResponse)
def post_analysis_intelligence(
    payload: SceneIntelligenceRequest,
    request: Request,
) -> SceneIntelligenceResponse:
    """Compute cloud-mask breakdown, provisional ML risk scores, and spatial-spectral clusters."""
    report_service = request.app.state.report_service
    try:
        return report_service.compute_intelligence(payload)
    except ProviderError as exc:
        raise HTTPException(
            status_code=_status_code_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc
