"""Root API v1 router."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1.analysis import router as analysis_router
from app.api.v1.ingestion import router as ingestion_router
from app.api.v1.pixels import router as pixels_router
from app.api.v1.reports import router as reports_router
from app.api.v1.scenes import router as scenes_router
from app.api.v1.tiles import router as tiles_router

router = APIRouter(prefix="/api/v1", tags=["v1"])
router.include_router(scenes_router)
router.include_router(ingestion_router)
router.include_router(pixels_router)
router.include_router(tiles_router)
router.include_router(analysis_router)
router.include_router(reports_router)


@router.get("/status")
def api_v1_status() -> dict[str, str]:
    """Return current API v1 capability status."""
    return {
        "api_version": "v1",
        "phase": "08-district-reports",
        "detail": (
            "Live/local ingestion, normalization, runtime /pixel queries, "
            "WebMercator PNG tiles, /analysis/summary, and district /reports "
            "aggregation with PDF/CSV/JSON export active."
        ),
    }
