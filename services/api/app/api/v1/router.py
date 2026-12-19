"""Root API v1 router."""

from __future__ import annotations

from fastapi import APIRouter, Request

from app.api.v1.analysis import router as analysis_router
from app.api.v1.ingestion import router as ingestion_router
from app.api.v1.pixels import router as pixels_router
from app.api.v1.reports import router as reports_router
from app.api.v1.scenes import router as scenes_router
from app.api.v1.tiles import router as tiles_router
from app.api.v1.weather import router as weather_router

router = APIRouter(prefix="/api/v1", tags=["v1"])
router.include_router(scenes_router)
router.include_router(ingestion_router)
router.include_router(pixels_router)
router.include_router(tiles_router)
router.include_router(analysis_router)
router.include_router(reports_router)
router.include_router(weather_router)


@router.get("/status")
def api_v1_status() -> dict[str, str]:
    """Return current API v1 capability status."""
    return {
        "api_version": "v1",
        "phase": "09-performance",
        "detail": (
            "Live/local ingestion, normalization, optimized runtime /pixel queries, "
            "WebMercator PNG tiles, /analysis/summary, /reports, and /observability/metrics active."
        ),
    }


@router.get("/observability/metrics")
def get_observability_metrics(request: Request) -> dict:
    """Return secret-safe runtime /pixel latency percentiles, RSS memory, and active engine."""
    metrics = request.app.state.metrics
    settings = request.app.state.settings
    return metrics.snapshot(configured_engine=settings.science_engine)
