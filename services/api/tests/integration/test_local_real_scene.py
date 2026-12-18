"""Offline real-scene integration test comparing Phase 01 live crop vs Phase 02 local import."""

from __future__ import annotations

import json
import shutil
import socket
from pathlib import Path

import numpy as np
import pytest
import rasterio
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

_REPO_ROOT = Path(__file__).resolve().parents[4]
_REAL_S2_DIR = (
    _REPO_ROOT
    / "datasets"
    / "raw"
    / "sentinel2"
    / "S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642"
    / "3ad21c658e58"
)


@pytest.mark.integration
def test_offline_local_import_matches_real_live_sentinel2_scene(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    if not (_REAL_S2_DIR / "manifest.json").is_file():
        pytest.skip("Phase 01 real Sentinel-2 local crop not present under datasets/raw/sentinel2.")

    # Disable all outbound TCP network connections to prove 100% offline local operation.
    def _block_network(*args: object, **kwargs: object) -> object:
        raise RuntimeError("Outbound network disabled during offline local-mode test.")

    monkeypatch.setattr(socket, "create_connection", _block_network)

    # Copy real captured scene into isolated temp data_dir so live Phase 01 registry isn't mutated.
    local_scene_copy = tmp_path / "raw" / "judge_s2_scene"
    shutil.copytree(_REAL_S2_DIR, local_scene_copy)
    live_manifest = json.loads((_REAL_S2_DIR / "manifest.json").read_text(encoding="utf-8"))

    settings = Settings(_env_file=None, data_dir=tmp_path)
    app = create_app(settings)
    client = TestClient(app)

    import_resp = client.post(
        "/api/v1/ingestion/import",
        json={
            "input_path": str(local_scene_copy),
            "sensor": "sentinel2",
            "aoi": {"bbox": [78.90, 21.05, 78.93, 21.08]},
        },
    )
    assert import_resp.status_code == 200
    imported = import_resp.json()["scene"]

    assert imported["source_item_id"] == live_manifest["source_item_id"]
    assert imported["acquired_at"] == live_manifest["acquired_at"]
    assert imported["crs"] == live_manifest["crs"]
    assert imported["bands"] == live_manifest["bands"]
    assert imported["acquisition_mode"] == "local"
    assert imported["fully_covers_aoi"] is True

    # Compare raw pixel arrays between live-fetched GeoTIFFs and local-imported assets.
    imported_assets = {a["band_id"]: a for a in imported["assets"]}
    for band in ("B04", "B08", "SCL"):
        live_tif = _REAL_S2_DIR / f"{band}.tif"
        local_tif = Path(imported_assets[band]["local_path"])
        with rasterio.open(live_tif) as src_live, rasterio.open(local_tif) as src_local:
            assert src_live.crs == src_local.crs
            assert src_live.transform == src_local.transform
            arr_live = src_live.read(1)
            arr_local = src_local.read(1)
            assert arr_live.size > 0
            assert np.array_equal(arr_live, arr_local)

    # Restart app and verify SQLite persistence with network still disabled.
    app.state.registry.close()
    restarted_app = create_app(settings)
    restarted_client = TestClient(restarted_app)
    fetched = restarted_client.get(f"/api/v1/scenes/{imported['scene_id']}")
    assert fetched.status_code == 200
    assert fetched.json()["source_item_id"] == live_manifest["source_item_id"]
    restarted_app.state.registry.close()
