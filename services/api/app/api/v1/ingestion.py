"""Ingestion fetch, local dataset import, upload, catalog refresh, and job status routes."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from app.providers.base import ProviderError
from app.schemas.jobs import FetchRequest, JobStatus, RefreshRequest
from app.schemas.local_import import LocalImportRequest, LocalImportResponse
from app.schemas.scenes import SensorType

router = APIRouter(tags=["ingestion"])


@router.post("/ingestion/fetch", response_model=JobStatus)
def start_fetch_job(payload: FetchRequest, request: Request) -> JobStatus:
    """Start or reuse a deduplicated bounded-AOI retrieval job."""
    job_manager = request.app.state.job_manager
    return job_manager.submit_fetch(payload, sync=False)


@router.post("/ingestion/import", response_model=LocalImportResponse)
def import_local_dataset(payload: LocalImportRequest, request: Request) -> LocalImportResponse:
    """Validate and register an allowlisted local Sentinel-2 or EMIT dataset without network."""
    local_provider = request.app.state.local_provider
    registry = request.app.state.registry
    try:
        record, warnings = local_provider.import_dataset(
            payload.input_path,
            sensor=payload.sensor,
            aoi=payload.aoi,
        )
    except ProviderError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc

    stored, created = registry.upsert_scene(record)
    return LocalImportResponse(scene=stored, created=created, validation_warnings=warnings)


@router.post("/ingestion/import/upload", response_model=LocalImportResponse)
async def upload_and_import_dataset(
    request: Request,
    files: Annotated[list[UploadFile], File()],
    sensor: Annotated[SensorType | None, Form()] = None,
) -> LocalImportResponse:
    """Save uploaded orbital files to a sandboxed staging folder and import them cleanly."""
    local_provider = request.app.state.local_provider
    registry = request.app.state.registry
    settings = request.app.state.settings

    buffered: list[tuple[str, bytes]] = []
    running_total = 0
    for upload in files:
        chunk = await upload.read()
        running_total += len(chunk)
        if running_total > settings.max_upload_bytes:
            raise HTTPException(
                status_code=413,
                detail={
                    "error_code": "UPLOAD_TOO_LARGE",
                    "message": f"Uploaded dataset exceeds {settings.max_upload_bytes} bytes limit.",
                },
            )
        buffered.append((upload.filename or "unnamed", chunk))

    try:
        upload_dir = local_provider.save_uploaded_files(buffered)
        record, warnings = local_provider.import_dataset(upload_dir, sensor=sensor)
    except ProviderError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc

    stored, created = registry.upsert_scene(record)
    return LocalImportResponse(scene=stored, created=created, validation_warnings=warnings)


@router.post("/ingestion/refresh", response_model=JobStatus)
def trigger_refresh(payload: RefreshRequest, request: Request) -> JobStatus:
    """Check upstream catalogs for newly published scenes over an AOI."""
    job_manager = request.app.state.job_manager
    return job_manager.run_refresh(payload)


@router.get("/jobs/{job_id}", response_model=JobStatus)
def get_job_status(job_id: str, request: Request) -> JobStatus:
    """Retrieve current status for a fetch or catalog refresh job."""
    registry = request.app.state.registry
    job = registry.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
    return job
