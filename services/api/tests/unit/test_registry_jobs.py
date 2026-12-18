"""Unit tests for SQLite registry deduplication, duplicate jobs, refresh, and v1 routes."""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.providers.base import AcquisitionProvider, ProviderUnavailableError
from app.schemas.scenes import AOIInput, AssetReference, SceneRecord, SceneSearchRequest


class _MockProvider(AcquisitionProvider):
    def __init__(
        self,
        *,
        sensor_name: str,
        collection_id: str,
        items: list[SceneRecord] | None = None,
        fail: bool = False,
    ) -> None:
        self.sensor_name = sensor_name
        self.collection_id = collection_id
        self._items = items or []
        self._fail = fail
        self.fetch_calls = 0

    def search(self, request: SceneSearchRequest) -> tuple[list[SceneRecord], str | None]:
        del request
        if self._fail:
            raise ProviderUnavailableError("Upstream catalog unreachable")
        return list(self._items), None

    def get_scene(self, source_item_id: str, aoi: AOIInput | None = None) -> SceneRecord:
        del aoi
        for rec in self._items:
            if rec.source_item_id == source_item_id:
                return rec
        raise KeyError(source_item_id)

    def fetch_aoi(
        self,
        source_item_id: str,
        aoi: AOIInput,
        output_dir: Path,
        bands: list[str] | None = None,
    ) -> SceneRecord:
        del aoi, bands
        self.fetch_calls += 1
        rec = self.get_scene(source_item_id)
        manifest_dir = output_dir / self.sensor_name / source_item_id
        manifest_dir.mkdir(parents=True, exist_ok=True)
        manifest = manifest_dir / "manifest.json"
        updated = rec.model_copy(
            update={
                "status": "fetched_raw",
                "local_artifact_ids": [f"{source_item_id}/B04.tif"],
                "manifest_path": str(manifest),
            }
        )
        manifest.write_text(json.dumps(updated.model_dump(mode="json")), encoding="utf-8")
        return updated


def _sample_record(item_id: str = "S2A_TEST_01") -> SceneRecord:
    return SceneRecord(
        scene_id=f"sentinel2:{item_id}",
        sensor="sentinel2",
        product="S2MSI2A",
        version="05.11",
        source_item_id=item_id,
        collection_id="sentinel-2-l2a",
        acquisition_mode="live",
        acquired_at=datetime(2026, 2, 12, 5, 30, tzinfo=UTC),
        ingested_at=datetime(2026, 2, 12, 6, 0, tzinfo=UTC),
        footprint_geojson={
            "type": "Polygon",
            "coordinates": [[[78.8, 20.9], [79.2, 20.9], [79.2, 21.3], [78.8, 21.3], [78.8, 20.9]]],
        },
        bbox=(78.8, 20.9, 79.2, 21.3),
        crs="EPSG:32644",
        cloud_cover_pct=4.5,
        aoi_coverage_pct=100.0,
        fully_covers_aoi=True,
        native_resolutions={"B04": 10.0},
        bands=["B04", "SCL"],
        assets=[
            AssetReference(
                band_id="B04",
                asset_key="B04",
                href_sanitized="https://example.invalid/B04.tif",
                native_resolution_m=10.0,
            )
        ],
        pipeline_version="0.1.1-ingestion",
    )


@pytest.mark.unit
def test_refresh_twice_deduplicates_scenes_and_reports_no_new_data(tmp_path: Path) -> None:
    s2 = _MockProvider(
        sensor_name="sentinel2",
        collection_id="sentinel-2-l2a",
        items=[_sample_record()],
    )
    emit = _MockProvider(sensor_name="emit", collection_id="C2408750690-LPCLOUD", items=[])
    app = create_app(
        Settings(_env_file=None, data_dir=tmp_path),
        providers_override={"sentinel2": s2, "emit": emit},
    )
    client = TestClient(app)

    refresh_payload = {
        "sensor": "all",
        "aoi": {"bbox": [78.9, 21.0, 79.1, 21.2]},
        "start_date": "2026-02-01",
        "end_date": "2026-02-28",
    }
    first = client.post("/api/v1/ingestion/refresh", json=refresh_payload)
    assert first.status_code == 200
    assert first.json()["state"] == "ready"
    assert first.json()["new_scenes_count"] == 1

    second = client.post("/api/v1/ingestion/refresh", json=refresh_payload)
    assert second.status_code == 200
    assert second.json()["state"] == "no-new-data"
    assert second.json()["new_scenes_count"] == 0
    assert second.json()["discovered_count"] == 1

    listed = client.get("/api/v1/scenes").json()
    assert listed["total"] == 1
    assert listed["items"][0]["scene_id"] == "sentinel2:S2A_TEST_01"

    readyz = client.get("/readyz").json()
    assert readyz["status"] == "ready"
    assert readyz["ready_scenes_count"] == 1


@pytest.mark.unit
def test_duplicate_fetch_jobs_reuse_existing_job_and_preserve_scenes_on_refresh_error(
    tmp_path: Path,
) -> None:
    s2 = _MockProvider(
        sensor_name="sentinel2",
        collection_id="sentinel-2-l2a",
        items=[_sample_record()],
    )
    emit = _MockProvider(sensor_name="emit", collection_id="C2408750690-LPCLOUD", items=[])
    app = create_app(
        Settings(_env_file=None, data_dir=tmp_path),
        providers_override={"sentinel2": s2, "emit": emit},
    )
    client = TestClient(app)

    fetch_payload = {
        "sensor": "sentinel2",
        "source_item_id": "S2A_TEST_01",
        "aoi": {"bbox": [78.9, 21.0, 79.1, 21.2]},
    }
    job1 = client.post("/api/v1/ingestion/fetch", json=fetch_payload).json()
    for _ in range(20):
        status = client.get(f"/api/v1/jobs/{job1['job_id']}").json()
        if status["state"] in {"ready", "error"}:
            break
        time.sleep(0.02)
    assert status["state"] == "ready"

    job2 = client.post("/api/v1/ingestion/fetch", json=fetch_payload).json()
    assert job2["job_id"] == job1["job_id"]
    assert s2.fetch_calls == 1

    # Simulate upstream failure on subsequent refresh: existing scene must remain preserved.
    s2._fail = True
    err_refresh = client.post(
        "/api/v1/ingestion/refresh",
        json={
            "sensor": "sentinel2",
            "aoi": {"bbox": [78.9, 21.0, 79.1, 21.2]},
            "start_date": "2026-02-01",
            "end_date": "2026-02-28",
        },
    ).json()
    assert err_refresh["state"] == "error"
    assert err_refresh["error_code"] == "PROVIDER_UNAVAILABLE"

    scene_resp = client.get("/api/v1/scenes/sentinel2:S2A_TEST_01")
    assert scene_resp.status_code == 200
    assert scene_resp.json()["status"] == "fetched_raw"


@pytest.mark.unit
def test_search_endpoint_returns_404_on_unknown_scene_and_surfaces_provider_status(
    tmp_path: Path,
) -> None:
    s2 = _MockProvider(sensor_name="sentinel2", collection_id="sentinel-2-l2a", items=[])
    emit = _MockProvider(sensor_name="emit", collection_id="C2408750690-LPCLOUD", fail=True)
    app = create_app(
        Settings(_env_file=None, data_dir=tmp_path),
        providers_override={"sentinel2": s2, "emit": emit},
    )
    client = TestClient(app)

    resp = client.post(
        "/api/v1/scenes/search",
        json={
            "sensor": "all",
            "aoi": {"bbox": [78.9, 21.0, 79.1, 21.2]},
            "start_date": "2026-02-01",
            "end_date": "2026-02-28",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["total_returned"] == 0
    statuses = {s["sensor"]: s for s in data["provider_statuses"]}
    assert statuses["sentinel2"]["status"] == "empty"
    assert statuses["emit"]["status"] == "provider_unavailable"

    assert client.get("/api/v1/scenes/sentinel2:DOES_NOT_EXIST").status_code == 404
