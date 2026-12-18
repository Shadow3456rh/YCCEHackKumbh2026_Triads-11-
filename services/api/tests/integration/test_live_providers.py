"""Live provider smoke tests against Planetary Computer STAC and NASA Earthdata CMR.

Separated from deterministic offline unit tests via `@pytest.mark.live`.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import earthaccess
import numpy as np
import pytest
import rasterio
import xarray as xr

from app.config import get_settings
from app.providers.emit import EmitProvider
from app.providers.sentinel2 import SENTINEL2_REQUIRED_BANDS, Sentinel2Provider
from app.schemas.scenes import AOIInput, SceneSearchRequest


@pytest.mark.live
def test_live_sentinel2_search_and_bounded_cog_crop(tmp_path: Path) -> None:
    settings = get_settings()
    provider = Sentinel2Provider(settings)
    aoi = AOIInput(bbox=(78.90, 21.05, 78.94, 21.09))

    records, _ = provider.search(
        SceneSearchRequest(
            sensor="sentinel2",
            aoi=aoi,
            start_date=date(2025, 1, 1),
            end_date=date(2026, 12, 18),
            max_cloud_cover=15.0,
            limit=3,
        )
    )
    assert len(records) >= 1
    candidate = records[0]
    assert candidate.sensor == "sentinel2"
    assert candidate.bands == list(SENTINEL2_REQUIRED_BANDS)
    assert candidate.crs is not None

    fetched = provider.fetch_aoi(
        candidate.source_item_id,
        aoi,
        tmp_path,
        bands=["B04", "B08", "SCL"],
    )
    assert fetched.status in {"fetched_raw", "partial_coverage"}
    assert fetched.manifest_path is not None
    manifest_text = Path(fetched.manifest_path).read_text(encoding="utf-8")
    assert "sig=" not in manifest_text

    present_assets = {a.band_id: a for a in fetched.assets if a.present and a.local_path}
    assert {"B04", "B08", "SCL"} <= set(present_assets.keys())

    with rasterio.open(present_assets["B04"].local_path) as ds:
        assert ds.crs is not None
        arr = ds.read(1)
        assert arr.size > 0
        assert np.isfinite(arr).any()
        assert float(arr.max()) > 0.0


@pytest.mark.live
def test_live_emit_india_search_and_stream_metadata() -> None:
    settings = get_settings()
    creds = settings.credentials_configured()
    if not creds["earthdata"]:
        pytest.skip("NASA Earthdata credentials not configured in .env")

    provider = EmitProvider(settings)
    # Search across major Indian agricultural belts to locate at least one genuine EMIT swath.
    candidate_aois = [
        ("vidarbha_maharashtra", AOIInput(bbox=(78.4, 20.5, 79.4, 21.5))),
        ("ludhiana_punjab", AOIInput(bbox=(75.4, 30.5, 76.4, 31.3))),
        ("indore_mp", AOIInput(bbox=(75.5, 22.3, 76.5, 23.1))),
    ]

    found_records = []
    matched_label = ""
    for label, aoi in candidate_aois:
        records, _ = provider.search(
            SceneSearchRequest(
                sensor="emit",
                aoi=aoi,
                start_date=date(2023, 1, 1),
                end_date=date(2024, 12, 31),
                limit=5,
            )
        )
        if records:
            found_records = records
            matched_label = label
            break

    assert len(found_records) >= 1, "No NASA EMIT L2A scenes found in candidate Indian AOIs."
    granule_rec = found_records[0]
    assert granule_rec.sensor == "emit"
    assert granule_rec.source_item_id.startswith("EMIT_L2A_RFL")
    assert matched_label

    # Stream NetCDF header/wavelengths without requiring a multi-GB full file write.
    granule, _, _ = provider._find_granule(granule_rec.source_item_id)
    rfl_links = [u for u in granule.data_links() if "_RFL_" in u and "UNCERT" not in u]
    assert len(rfl_links) >= 1
    opened = earthaccess.open([rfl_links[0]])
    assert len(opened) >= 1
    with xr.open_dataset(opened[0], engine="h5netcdf", group="sensor_band_parameters") as bp:
        wavelengths = bp["wavelengths"].values
        assert wavelengths.size >= 285
        assert float(wavelengths.min()) < 450.0
        assert float(wavelengths.max()) > 2400.0
    with xr.open_dataset(opened[0], engine="h5netcdf", group="location") as loc:
        assert "glt_x" in loc and "glt_y" in loc
