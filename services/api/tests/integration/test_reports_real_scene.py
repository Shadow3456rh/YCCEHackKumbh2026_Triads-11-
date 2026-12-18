"""Real-scene integration test verifying Phase 08 report generation and PDF/CSV/JSON exports."""

from __future__ import annotations

import csv
import io
import json

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.config import get_settings
from app.main import create_app

_TARGET_SCENE_ID = "sentinel2:S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642"


@pytest.mark.integration
def test_real_scene_district_report_and_pdf_export() -> None:
    settings = get_settings()
    app = create_app(settings)
    meta = app.state.cube_store.load_metadata(
        "sentinel2",
        _TARGET_SCENE_ID,
        settings.pipeline_version,
    )
    if meta is None:
        app.state.cube_store.close_all()
        app.state.registry.close()
        pytest.skip("Real normalized Nagpur-Wardha Sentinel-2 cube not present.")

    client = TestClient(app)
    try:
        summary = client.post(
            "/api/v1/analysis/summary",
            json={"scene_id": _TARGET_SCENE_ID},
        ).json()

        payload = {
            "scene_id": _TARGET_SCENE_ID,
            "scope_type": "user_aoi",
            "scope_name": "Nagpur_Wardha_EO_Extent",
            "top_k_zones": 5,
        }
        rep_resp = client.post("/api/v1/reports/generate", json=payload)
        assert rep_resp.status_code == 200
        report = rep_resp.json()
        ab = report["area_breakdown"]

        assert ab["total_clipped_pixels"] == summary["total_pixels"]
        assert ab["eligible_pixels"] == summary["eligible_pixels"]
        assert ab["excluded_pixels"] == summary["excluded_pixels"]
        assert ab["analyzed_agricultural_area_ha"] == pytest.approx(
            summary["analyzed_area_ha"], abs=0.05
        )
        assert ab["reconciliation_ok"] is True
        assert report["provenance"]["scene_id"] == _TARGET_SCENE_ID
        assert report["provenance"]["generator_mode"] == "deterministic_offline"
        assert report["temporal_delta"] is not None
        assert report["temporal_delta"]["days_between"] >= 1

        pdf_resp = client.post("/api/v1/reports/export?format=pdf", json=payload)
        assert pdf_resp.status_code == 200
        assert pdf_resp.content.startswith(b"%PDF")
        reader = PdfReader(io.BytesIO(pdf_resp.content))
        pdf_text = "\n".join(page.extract_text() or "" for page in reader.pages)
        assert report["report_id"] in pdf_text
        assert "Nagpur_Wardha_EO_Extent" in pdf_text
        assert "2026-01-15" in pdf_text
        assert "CAVEAT" in pdf_text

        csv_resp = client.post("/api/v1/reports/export?format=csv", json=payload)
        assert csv_resp.status_code == 200
        csv_rows = list(csv.reader(io.StringIO(csv_resp.text)))
        assert any(
            r[:2] == ["metadata", "report_id"] and r[2] == report["report_id"] for r in csv_rows
        )

        json_resp = client.post("/api/v1/reports/export?format=json", json=payload)
        assert json_resp.status_code == 200
        assert json.loads(json_resp.text)["report_id"] == report["report_id"]
    finally:
        app.state.cube_store.close_all()
        app.state.registry.close()
