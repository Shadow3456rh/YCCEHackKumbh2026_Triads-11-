"""Root API v1 router; domain endpoints are added in Phases 01-08."""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/api/v1", tags=["v1"])


@router.get("/status")
def api_v1_status() -> dict[str, str]:
    """Return honest Phase 00 API v1 scaffold status."""
    return {
        "api_version": "v1",
        "phase": "00-foundation",
        "detail": (
            "Domain scene, ingestion, pixel, tile, and report endpoints arrive in Phases 01-08."
        ),
    }
