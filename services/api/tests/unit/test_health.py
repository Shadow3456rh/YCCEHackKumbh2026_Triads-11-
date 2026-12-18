"""Unit tests for /healthz, /readyz, and /api/v1/status."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.mark.unit
def test_healthz_returns_honest_phase01_status(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        data_dir=tmp_path,
        earthdata_token="do-not-leak-me",
    )
    client = TestClient(create_app(settings))

    response = client.get("/healthz")
    assert response.status_code == 200
    payload = response.json()

    assert payload["status"] == "ok"
    assert payload["service"] == "SpectraEarth API"
    assert payload["pipeline_version"] == "0.1.3-normalization"
    assert payload["data_dir_exists"] is True
    assert payload["uptime_seconds"] >= 0.0
    assert payload["credentials_configured"] == {
        "earthdata": True,
        "planetary_computer_key": False,
    }
    assert "do-not-leak-me" not in response.text

    sources = {s["id"]: s for s in payload["sources"]}
    assert list(sources.keys()) == ["sentinel-2-l2a", "nasa-emit-l2a"]
    assert sources["sentinel-2-l2a"]["status"] == "available"
    assert sources["nasa-emit-l2a"]["status"] == "available"


@pytest.mark.unit
def test_healthz_marks_emit_not_configured_without_earthdata_creds(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        data_dir=tmp_path,
        earthdata_username="",
        earthdata_password="",
        earthdata_token="",
    )
    client = TestClient(create_app(settings))
    payload = client.get("/healthz").json()
    sources = {s["id"]: s for s in payload["sources"]}
    assert sources["sentinel-2-l2a"]["status"] == "available"
    assert sources["nasa-emit-l2a"]["status"] == "not_configured"


@pytest.mark.unit
def test_readyz_distinguishes_present_empty_and_missing_data_dir(tmp_path: Path) -> None:
    existing_client = TestClient(create_app(Settings(_env_file=None, data_dir=tmp_path)))
    resp_ok = existing_client.get("/readyz")
    assert resp_ok.status_code == 200
    assert resp_ok.json()["status"] == "ready_empty"
    assert resp_ok.json()["ready_scenes_count"] == 0

    missing_dir = tmp_path / "does-not-exist"
    missing_client = TestClient(create_app(Settings(_env_file=None, data_dir=missing_dir)))
    resp_missing = missing_client.get("/readyz")
    assert resp_missing.status_code == 200
    assert resp_missing.json()["status"] == "degraded"
    assert resp_missing.json()["data_dir_exists"] is False


@pytest.mark.unit
def test_api_v1_status_endpoint(tmp_path: Path) -> None:
    client = TestClient(create_app(Settings(_env_file=None, data_dir=tmp_path)))
    response = client.get("/api/v1/status")
    assert response.status_code == 200
    assert response.json()["api_version"] == "v1"
    assert response.json()["phase"] == "08-district-reports"
