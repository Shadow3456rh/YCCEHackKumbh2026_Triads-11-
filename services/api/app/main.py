"""FastAPI application factory, registry/provider wiring, and health endpoints."""

from __future__ import annotations

import time
from datetime import UTC, datetime
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import router as v1_router
from app.config import Settings, get_settings
from app.geo.normalizer import SceneNormalizer
from app.jobs.manager import JobManager
from app.observability.timing import RuntimeMetricsTracker
from app.providers.base import AcquisitionProvider
from app.providers.emit import EmitProvider
from app.providers.landsat import LandsatProvider
from app.providers.local import LocalDatasetProvider
from app.providers.sentinel2 import Sentinel2Provider
from app.registry.store import RegistryStore
from app.reports.aggregator import ReportService
from app.schemas.health import HealthResponse, ReadinessResponse, SourceStatus
from app.schemas.scenes import SensorType
from app.storage.cube_store import CubeStore
from app.storage.runtime_service import RuntimeAnalysisService
from app.storage.tile_service import TileService


def create_app(
    settings: Settings | None = None,
    *,
    providers_override: dict[SensorType, AcquisitionProvider] | None = None,
) -> FastAPI:
    """Build and configure the SpectraEarth FastAPI application."""
    cfg = settings or get_settings()
    started_monotonic = time.monotonic()

    registry_db = (
        cfg.data_dir / "registry" / "spectraearth.sqlite"
        if cfg.data_dir.exists()
        else Path(":memory:")
    )
    registry = RegistryStore(registry_db)

    providers: dict[SensorType, AcquisitionProvider] = providers_override or {
        "sentinel2": Sentinel2Provider(cfg),
        "emit": EmitProvider(cfg),
        "landsat": LandsatProvider(cfg),
    }
    local_provider = LocalDatasetProvider(cfg)
    cube_store = CubeStore(cfg.data_dir)
    metrics = RuntimeMetricsTracker()
    normalizer = SceneNormalizer(settings=cfg, registry=registry, cube_store=cube_store)
    runtime_service = RuntimeAnalysisService(
        settings=cfg,
        registry=registry,
        cube_store=cube_store,
        metrics=metrics,
    )
    tile_service = TileService(settings=cfg, registry=registry, cube_store=cube_store)
    report_service = ReportService(settings=cfg, registry=registry, cube_store=cube_store)
    job_manager = JobManager(registry=registry, providers=providers, settings=cfg)

    app = FastAPI(
        title=cfg.app_name,
        version=cfg.app_version,
        description="SpectraEarth SDG-01 Orbital Planet Health Monitor API",
    )
    app.state.settings = cfg
    app.state.registry = registry
    app.state.providers = providers
    app.state.local_provider = local_provider
    app.state.cube_store = cube_store
    app.state.metrics = metrics
    app.state.normalizer = normalizer
    app.state.runtime_service = runtime_service
    app.state.tile_service = tile_service
    app.state.report_service = report_service
    app.state.job_manager = job_manager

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
            "Earthdata credentials configured; NASA EMIT L2A catalog search ready."
            if creds["earthdata"]
            else "Earthdata credentials not configured in .env; EMIT search disabled."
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
                    status="available",
                    detail="Planetary Computer public STAC catalog & COG windowing active.",
                    last_checked_at=None,
                ),
                SourceStatus(
                    id="nasa-emit-l2a",
                    label="NASA EMIT L2A",
                    collection="C2408750690-LPCLOUD",
                    status="available" if creds["earthdata"] else "not_configured",
                    detail=emit_detail,
                    last_checked_at=None,
                ),
                SourceStatus(
                    id="landsat-c2-l2",
                    label="Landsat 8/9 C2 L2",
                    collection="landsat-c2-l2",
                    status="available",
                    detail="Planetary Computer public STAC catalog & COG windowing active (30 m + thermal ST_B10).",
                    last_checked_at=None,
                ),
            ],
        )

    @app.get("/readyz", response_model=ReadinessResponse, tags=["system"])
    def readyz() -> ReadinessResponse:
        """Report honest local storage and registered/local-ready scene counts."""
        data_exists = cfg.data_dir.exists()
        scene_count = registry.count_scenes() if data_exists else 0
        local_ready_count = registry.count_local_ready_scenes() if data_exists else 0
        if not data_exists:
            status = "degraded"
            detail = "Configured DATA_DIR does not exist on disk."
        elif scene_count > 0:
            status = "ready"
            detail = (
                f"{scene_count} scene(s) in registry "
                f"({local_ready_count} locally cached/imported)."
            )
        else:
            status = "ready_empty"
            detail = "Data directory present; 0 scenes discovered or imported yet."
        return ReadinessResponse(
            status=status,
            data_dir_exists=data_exists,
            ready_scenes_count=scene_count,
            detail=detail,
            timestamp=datetime.now(UTC),
        )

    return app


app = create_app()
