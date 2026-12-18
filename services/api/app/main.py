"""FastAPI application factory and health/readiness endpoints."""

from __future__ import annotations

import time
from datetime import UTC, datetime

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import router as v1_router
from app.config import Settings, get_settings
from app.schemas.health import HealthResponse, ReadinessResponse, SourceStatus


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build and configure the SpectraEarth FastAPI application."""
    cfg = settings or get_settings()
    started_monotonic = time.monotonic()

    app = FastAPI(
        title=cfg.app_name,
        version=cfg.app_version,
        description="SpectraEarth SDG-01 Orbital Planet Health Monitor API",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.api_cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    app.include_router(v1_router)

    @app.get("/healthz", response_model=HealthResponse, tags=["system"])
    def healthz() -> HealthResponse:
        """Report actual backend process health and honest provider integration state."""
        creds = cfg.credentials_configured()
        emit_detail = (
            "Earthdata credentials detected; live provider client arrives in Phase 01."
            if creds["earthdata"]
            else "Earthdata credentials not configured; live provider client arrives in Phase 01."
        )
        return HealthResponse(
            status="ok",
            service=cfg.app_name,
            version=cfg.app_version,
            pipeline_version=cfg.pipeline_version,
            timestamp=datetime.now(UTC),
            uptime_seconds=round(time.monotonic() - started_monotonic, 3),
            data_dir_exists=cfg.data_dir.exists(),
            credentials_configured=creds,
            sources=[
                SourceStatus(
                    id="sentinel-2-l2a",
                    label="Sentinel-2 L2A",
                    collection="sentinel-2-l2a",
                    status="phase_01_pending",
                    detail="Planetary Computer STAC catalog search arrives in Phase 01.",
                    last_checked_at=None,
                ),
                SourceStatus(
                    id="nasa-emit-l2a",
                    label="NASA EMIT L2A",
                    collection="C2408750690-LPCLOUD",
                    status="phase_01_pending" if creds["earthdata"] else "not_configured",
                    detail=emit_detail,
                    last_checked_at=None,
                ),
            ],
        )

    @app.get("/readyz", response_model=ReadinessResponse, tags=["system"])
    def readyz() -> ReadinessResponse:
        """Report honest local storage and scene readiness without inventing scene counts."""
        data_exists = cfg.data_dir.exists()
        return ReadinessResponse(
            status="ready_empty" if data_exists else "degraded",
            data_dir_exists=data_exists,
            ready_scenes_count=0,
            detail=(
                "Data directory present; scene registry and ingestion arrive in Phases 01-02."
                if data_exists
                else "Configured DATA_DIR does not exist on disk."
            ),
            timestamp=datetime.now(UTC),
        )

    return app


app = create_app()
