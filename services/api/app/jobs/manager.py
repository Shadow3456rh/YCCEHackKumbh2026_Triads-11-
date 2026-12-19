"""Bounded background fetch and catalog refresh job orchestration."""

from __future__ import annotations

import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

from app.config import Settings
from app.providers.base import (
    AcquisitionProvider,
    MissingCredentialsError,
    ProviderError,
    aoi_hash,
)
from app.registry.store import RegistryStore
from app.schemas.jobs import FetchRequest, JobStatus, RefreshRequest
from app.schemas.scenes import (
    ProviderSearchStatus,
    SceneRecord,
    SceneSearchRequest,
    SceneSearchResponse,
    SensorType,
)


class JobManager:
    """Coordinates search, deduplicated AOI fetches, and periodic refresh checks."""

    def __init__(
        self,
        registry: RegistryStore,
        providers: dict[SensorType, AcquisitionProvider],
        settings: Settings,
        *,
        max_workers: int = 2,
    ) -> None:
        self._registry = registry
        self._providers = providers
        self._settings = settings
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers,
            thread_name_prefix="spectra-ingest",
        )

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False)

    def search_catalog(self, request: SceneSearchRequest) -> SceneSearchResponse:
        target_sensors: list[SensorType] = (
            ["sentinel2", "emit", "landsat"] if request.sensor == "all" else [request.sensor]
        )
        all_records: list[SceneRecord] = []
        statuses: list[ProviderSearchStatus] = []
        next_tokens: list[str] = []

        for sensor in target_sensors:
            provider = self._providers.get(sensor)
            if provider is None:
                continue
            checked_at = datetime.now(UTC)
            try:
                records, next_tok = provider.search(request)
                for rec in records:
                    stored, _ = self._registry.upsert_scene(rec)
                    all_records.append(stored)
                if next_tok is not None:
                    next_tokens.append(next_tok)
                statuses.append(
                    ProviderSearchStatus(
                        sensor=sensor,
                        collection_id=provider.collection_id,
                        status="ok" if records else "empty",
                        error_code=None,
                        message=(
                            f"Found {len(records)} scene(s)."
                            if records
                            else "No scenes matched AOI and date window."
                        ),
                        checked_at=checked_at,
                    )
                )
            except MissingCredentialsError as exc:
                statuses.append(
                    ProviderSearchStatus(
                        sensor=sensor,
                        collection_id=provider.collection_id,
                        status="credentials_missing",
                        error_code=exc.error_code,
                        message=exc.message,
                        checked_at=checked_at,
                    )
                )
            except ProviderError as exc:
                statuses.append(
                    ProviderSearchStatus(
                        sensor=sensor,
                        collection_id=provider.collection_id,
                        status="provider_unavailable" if exc.retryable else "error",
                        error_code=exc.error_code,
                        message=exc.message,
                        checked_at=checked_at,
                    )
                )
            except Exception as exc:
                statuses.append(
                    ProviderSearchStatus(
                        sensor=sensor,
                        collection_id=provider.collection_id,
                        status="error",
                        error_code="UNEXPECTED_PROVIDER_ERROR",
                        message=str(exc),
                        checked_at=checked_at,
                    )
                )

        all_records.sort(key=lambda r: r.acquired_at, reverse=True)
        next_page_token = next_tokens[0] if len(target_sensors) == 1 and next_tokens else None
        return SceneSearchResponse(
            items=all_records,
            total_returned=len(all_records),
            next_page_token=next_page_token,
            provider_statuses=statuses,
            checked_at=datetime.now(UTC),
        )

    def submit_fetch(self, request: FetchRequest, *, sync: bool = False) -> JobStatus:
        bands_key = ",".join(sorted(request.bands)) if request.bands else "all"
        dedupe_key = (
            f"fetch:{request.sensor}:{request.source_item_id}:"
            f"{aoi_hash(request.aoi)}:{bands_key}"
        )
        existing = self._registry.find_reusable_job(dedupe_key)
        if existing is not None:
            return existing

        job_id = f"job-{uuid.uuid4().hex[:12]}"
        job = self._registry.save_job(
            job_id=job_id,
            job_type="fetch",
            dedupe_key=dedupe_key,
            state="queued",
            progress_if_known=0.0,
            message=f"Queued {request.sensor} fetch for {request.source_item_id}.",
            scene_id=f"{request.sensor}:{request.source_item_id}",
        )

        if sync:
            return self._execute_fetch(job_id, request)
        self._executor.submit(self._execute_fetch, job_id, request)
        return job

    def _execute_fetch(self, job_id: str, request: FetchRequest) -> JobStatus:
        started_t = time.monotonic()
        self._registry.update_job(
            job_id,
            state="running",
            progress_if_known=0.08,
            message="Starting fast parallel satellite download…",
        )
        provider = self._providers[request.sensor]
        raw_root: Path = self._settings.data_dir / "raw"

        def _on_progress(done: int, total: int, band_label: str) -> None:
            if total <= 0:
                return
            frac = min(0.95, 0.08 + 0.87 * (done / total))
            elapsed = max(0.1, time.monotonic() - started_t)
            eta_s = max(0, int(round((elapsed / max(1, done)) * max(0, total - done))))
            eta_text = f" · ~{eta_s}s left" if done < total and eta_s > 0 else ""
            if band_label.startswith("raw:"):
                msg = f"{band_label[4:].strip()}{eta_text}"
            else:
                msg = f"Downloaded {done}/{total} layers ({band_label}){eta_text}"
            self._registry.update_job(
                job_id,
                state="running",
                progress_if_known=round(frac, 3),
                message=msg,
            )

        try:
            try:
                record = provider.fetch_aoi(
                    request.source_item_id,
                    request.aoi,
                    raw_root,
                    bands=request.bands,
                    progress_cb=_on_progress,
                )
            except TypeError:
                # Backward compatibility with custom test doubles without progress_cb.
                record = provider.fetch_aoi(
                    request.source_item_id,
                    request.aoi,
                    raw_root,
                    bands=request.bands,
                )
            stored, _ = self._registry.upsert_scene(record)
            elapsed_total = time.monotonic() - started_t
            return self._registry.update_job(
                job_id,
                state="ready",
                progress_if_known=1.0,
                message=(
                    f"Downloaded {len(stored.local_artifact_ids)} layers in "
                    f"{elapsed_total:.1f}s ({stored.aoi_coverage_pct or 0.0:.0f}% area covered)."
                ),
                scene_id=stored.scene_id,
                discovered_count=1,
                new_scenes_count=1,
                retryable=False,
                error_code=None,
                manifest_path=stored.manifest_path,
            )
        except ProviderError as exc:
            return self._registry.update_job(
                job_id,
                state="error",
                progress_if_known=None,
                message=exc.message,
                retryable=exc.retryable,
                error_code=exc.error_code,
            )
        except Exception as exc:
            return self._registry.update_job(
                job_id,
                state="error",
                progress_if_known=None,
                message=str(exc),
                retryable=False,
                error_code="FETCH_FAILED",
            )

    def run_refresh(self, request: RefreshRequest) -> JobStatus:
        job_id = f"refresh-{uuid.uuid4().hex[:12]}"
        checkpoint_key = f"refresh:{request.sensor}:{aoi_hash(request.aoi)}"
        self._registry.save_job(
            job_id=job_id,
            job_type="refresh",
            dedupe_key=None,
            state="queued",
            progress_if_known=0.0,
            message="Queued catalog refresh check.",
        )

        if request.run_async:
            self._executor.submit(self._execute_refresh, job_id, checkpoint_key, request)
            queued = self._registry.get_job(job_id)
            assert queued is not None
            return queued

        return self._execute_refresh(job_id, checkpoint_key, request)

    def _execute_refresh(
        self,
        job_id: str,
        checkpoint_key: str,
        request: RefreshRequest,
    ) -> JobStatus:
        self._registry.update_job(
            job_id,
            state="running",
            progress_if_known=0.3,
            message="Checking upstream catalogs for newly published scenes.",
        )

        target_sensors: list[SensorType] = (
            ["sentinel2", "emit", "landsat"] if request.sensor == "all" else [request.sensor]
        )
        search_req = SceneSearchRequest(
            sensor=request.sensor,
            aoi=request.aoi,
            start_date=request.start_date,
            end_date=request.end_date,
            max_cloud_cover=request.max_cloud_cover,
            limit=request.limit,
        )

        discovered_total = 0
        new_total = 0
        success_providers = 0
        errors: list[tuple[str, str, bool]] = []

        for sensor in target_sensors:
            provider = self._providers[sensor]
            try:
                records, _ = provider.search(search_req)
                success_providers += 1
                discovered_total += len(records)
                for rec in records:
                    _, is_new = self._registry.upsert_scene(rec)
                    if is_new:
                        new_total += 1
            except ProviderError as exc:
                errors.append((exc.error_code, exc.message, exc.retryable))
            except Exception as exc:
                errors.append(("REFRESH_PROVIDER_ERROR", str(exc), True))

        if success_providers == 0 and errors:
            code, msg, retryable = errors[0]
            self._registry.record_refresh_checkpoint(
                checkpoint_key,
                state="error",
                error_code=code,
            )
            return self._registry.update_job(
                job_id,
                state="error",
                progress_if_known=None,
                message=f"Refresh failed without altering existing scenes: {msg}",
                discovered_count=0,
                new_scenes_count=0,
                retryable=retryable,
                error_code=code,
            )

        if new_total > 0:
            state = "ready"
            msg = (
                f"Refresh discovered {discovered_total} scene(s); "
                f"{new_total} new scene(s) added to registry."
            )
        else:
            state = "no-new-data"
            msg = (
                f"Refresh checked {discovered_total} scene(s); "
                "no new observations since last check."
            )

        if errors:
            msg = f"{msg} Partial provider warning: {errors[0][0]}."

        self._registry.record_refresh_checkpoint(checkpoint_key, state=state, error_code=None)
        return self._registry.update_job(
            job_id,
            state=state,
            progress_if_known=1.0,
            message=msg,
            discovered_count=discovered_total,
            new_scenes_count=new_total,
            retryable=False,
            error_code=None,
        )
