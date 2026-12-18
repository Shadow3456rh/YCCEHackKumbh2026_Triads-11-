"""Root API v1 router."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1.ingestion import router as ingestion_router
from app.api.v1.scenes import router as scenes_router

router = APIRouter(prefix="/api/v1", tags=["v1"])
router.include_router(scenes_router)
router.include_router(ingestion_router)


@router.get("/status")
def api_v1_status() -> dict[str, str]:
    """Return current API v1 capability status."""
    return {
        "api_version": "v1",
        "phase": "02-local-dataset",
        "detail": (
            "Live Sentinel-2/EMIT ingestion and offline local dataset import active; "
            "normalization, spectral physics, pixel, tile, and report APIs follow in Phases 03-08."
        ),
    }
