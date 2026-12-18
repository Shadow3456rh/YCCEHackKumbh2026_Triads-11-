"""Ingestion fetch, background catalog refresh, and job status endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.schemas.jobs import FetchRequest, JobStatus, RefreshRequest

router = APIRouter(tags=["ingestion"])


@router.post("/ingestion/fetch", response_model=JobStatus)
def start_fetch_job(payload: FetchRequest, request: Request) -> JobStatus:
    """Start or reuse a deduplicated bounded-AOI retrieval job."""
    job_manager = request.app.state.job_manager
    return job_manager.submit_fetch(payload, sync=False)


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
