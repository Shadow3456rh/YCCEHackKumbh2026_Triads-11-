"""Deterministic offline unit tests for AOI validation, providers, retries, and band mapping."""

from __future__ import annotations

from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pystac
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.providers.base import (
    ExpiredTokenError,
    MissingCredentialsError,
    MissingRequiredBandsError,
    ProviderUnavailableError,
    retry_with_backoff,
    sanitize_url,
)
from app.providers.emit import EmitProvider
from app.providers.sentinel2 import (
    SENTINEL2_REQUIRED_BANDS,
    Sentinel2Provider,
)
from app.schemas.scenes import AOIInput, SceneSearchRequest


def _make_stac_item(
    item_id: str,
    *,
    bands: tuple[str, ...] = SENTINEL2_REQUIRED_BANDS,
    cloud_cover: float = 12.0,
    bbox: list[float] | None = None,
) -> pystac.Item:
    b = bbox or [78.8, 20.9, 79.2, 21.3]
    geom = {
        "type": "Polygon",
        "coordinates": [
            [
                [b[0], b[1]],
                [b[2], b[1]],
                [b[2], b[3]],
                [b[0], b[3]],
                [b[0], b[1]],
            ]
        ],
    }
    item = pystac.Item(
        id=item_id,
        geometry=geom,
        bbox=b,
        datetime=datetime(2026, 2, 10, 5, 30, tzinfo=UTC),
        properties={
            "eo:cloud_cover": cloud_cover,
            "proj:epsg": 32644,
            "s2:product_type": "S2MSI2A",
            "s2:processing_baseline": "05.11",
        },
        collection="sentinel-2-l2a",
    )
    for idx, band in enumerate(bands):
        item.add_asset(
            band,
            pystac.Asset(
                href=f"https://example.invalid/sentinel2/{item_id}/{band}.tif?sig=SECRET_SAS_TOKEN",
                media_type="image/tiff; application=geotiff; profile=cloud-optimized",
                extra_fields={"eo:bands": [{"name": band, "common_name": band.lower()}]}
                if idx % 2 == 0
                else {},
            ),
        )
    return item


class _FakeSearch:
    def __init__(self, items: list[pystac.Item]) -> None:
        self._items = items

    def items(self) -> list[pystac.Item]:
        return self._items


class _FakeStacClient:
    def __init__(self, items: list[pystac.Item], fail_times: int = 0) -> None:
        self._items = items
        self._fail_times = fail_times
        self.calls = 0

    def search(self, **kwargs: Any) -> _FakeSearch:
        self.calls += 1
        if self.calls <= self._fail_times:
            raise ConnectionError("Temporary STAC gateway reset")
        ids = kwargs.get("ids")
        if ids:
            matched = [i for i in self._items if i.id in ids]
            return _FakeSearch(matched)
        max_items = kwargs.get("max_items", len(self._items))
        return _FakeSearch(self._items[:max_items])


@pytest.mark.unit
def test_aoi_validation_rejects_malformed_bounds_and_geometries() -> None:
    with pytest.raises(ValidationError):
        AOIInput(bbox=(79.5, 21.0, 79.0, 21.5))  # min_lon >= max_lon
    with pytest.raises(ValidationError):
        AOIInput(bbox=(200.0, 21.0, 201.0, 21.5))  # out of range
    with pytest.raises(ValidationError):
        AOIInput(bbox=(70.0, 15.0, 78.0, 22.0))  # > 5 deg resource limit
    with pytest.raises(ValidationError):
        AOIInput(geometry={"type": "Point", "coordinates": [79.0, 21.0]})
    with pytest.raises(ValidationError):
        AOIInput(bbox=(78.9, 21.0, 79.0, 21.1), geometry={"type": "Polygon", "coordinates": []})

    valid_poly = AOIInput(
        geometry={
            "type": "Polygon",
            "coordinates": [[[78.9, 21.0], [79.0, 21.0], [79.0, 21.1], [78.9, 21.1], [78.9, 21.0]]],
        }
    )
    assert valid_poly.to_bbox() == (78.9, 21.0, 79.0, 21.1)


@pytest.mark.unit
def test_search_request_rejects_bad_date_window_and_page_token() -> None:
    aoi = AOIInput(bbox=(78.9, 21.0, 79.0, 21.1))
    with pytest.raises(ValidationError):
        SceneSearchRequest(
            aoi=aoi,
            start_date=date(2026, 2, 10),
            end_date=date(2026, 2, 1),
        )
    with pytest.raises(ValidationError):
        SceneSearchRequest(
            aoi=aoi,
            start_date=date(2022, 1, 1),
            end_date=date(2026, 1, 1),
        )
    with pytest.raises(ValidationError):
        SceneSearchRequest(
            aoi=aoi,
            start_date=date(2026, 1, 1),
            end_date=date(2026, 2, 1),
            page_token="-1",
        )


@pytest.mark.unit
def test_sanitize_url_strips_sas_tokens_and_credentials() -> None:
    raw = "https://user:pass@storage.example.com/container/B04.tif?se=2026-12-18&sig=topsecret#frag"
    assert sanitize_url(raw) == "https://storage.example.com/container/B04.tif"


@pytest.mark.unit
def test_sentinel2_asset_mapping_pagination_and_no_b10(tmp_path: Path) -> None:
    assert "B10" not in SENTINEL2_REQUIRED_BANDS
    assert len(SENTINEL2_REQUIRED_BANDS) == 13

    items = [_make_stac_item(f"S2A_TILE_{i}") for i in range(5)]
    fake_client = _FakeStacClient(items)
    provider = Sentinel2Provider(
        Settings(_env_file=None, data_dir=tmp_path),
        client_factory=lambda _url: fake_client,
        sign_fn=lambda item: item,
    )
    req_p1 = SceneSearchRequest(
        sensor="sentinel2",
        aoi=AOIInput(bbox=(78.9, 21.0, 79.1, 21.2)),
        start_date=date(2026, 1, 1),
        end_date=date(2026, 3, 1),
        limit=2,
    )
    page1, token1 = provider.search(req_p1)
    assert len(page1) == 2
    assert token1 == "2"
    assert page1[0].bands == list(SENTINEL2_REQUIRED_BANDS)
    assert page1[0].fully_covers_aoi is True
    assert all("SECRET_SAS_TOKEN" not in a.href_sanitized for a in page1[0].assets)

    req_p2 = req_p1.model_copy(update={"page_token": token1})
    page2, token2 = provider.search(req_p2)
    assert [r.source_item_id for r in page2] == ["S2A_TILE_2", "S2A_TILE_3"]
    assert token2 == "4"


@pytest.mark.unit
def test_sentinel2_rejects_missing_required_bands(tmp_path: Path) -> None:
    incomplete_bands = tuple(b for b in SENTINEL2_REQUIRED_BANDS if b != "SCL")
    item = _make_stac_item("S2A_NO_SCL", bands=incomplete_bands)
    provider = Sentinel2Provider(
        Settings(_env_file=None, data_dir=tmp_path),
        client_factory=lambda _url: _FakeStacClient([item]),
        sign_fn=lambda it: it,
    )
    req = SceneSearchRequest(
        sensor="sentinel2",
        aoi=AOIInput(bbox=(78.9, 21.0, 79.1, 21.2)),
        start_date=date(2026, 1, 1),
        end_date=date(2026, 3, 1),
    )
    with pytest.raises(MissingRequiredBandsError) as exc_info:
        provider.search(req)
    assert "SCL" in exc_info.value.message


@pytest.mark.unit
def test_sentinel2_empty_search_and_network_failure(tmp_path: Path) -> None:
    empty_provider = Sentinel2Provider(
        Settings(_env_file=None, data_dir=tmp_path),
        client_factory=lambda _url: _FakeStacClient([]),
        sign_fn=lambda it: it,
    )
    req = SceneSearchRequest(
        sensor="sentinel2",
        aoi=AOIInput(bbox=(78.9, 21.0, 79.1, 21.2)),
        start_date=date(2026, 1, 1),
        end_date=date(2026, 3, 1),
    )
    records, next_tok = empty_provider.search(req)
    assert records == []
    assert next_tok is None

    def _failing_client(_url: str) -> Any:
        raise TimeoutError("DNS resolution timed out")

    failing_provider = Sentinel2Provider(
        Settings(_env_file=None, data_dir=tmp_path),
        client_factory=_failing_client,
        sign_fn=lambda it: it,
    )
    with pytest.raises(ProviderUnavailableError):
        failing_provider.search(req)


@pytest.mark.unit
def test_retry_with_backoff_and_expired_token_renewal() -> None:
    state = {"attempts": 0, "refreshed": 0}
    sleeps: list[float] = []

    def _op() -> str:
        state["attempts"] += 1
        if state["attempts"] == 1:
            raise ExpiredTokenError("403 signature expired")
        if state["attempts"] == 2:
            raise ConnectionError("reset by peer")
        return "ok"

    def _refresh() -> None:
        state["refreshed"] += 1

    result = retry_with_backoff(
        _op,
        max_attempts=3,
        base_delay_s=0.1,
        on_expired_token=_refresh,
        sleep_fn=sleeps.append,
    )
    assert result == "ok"
    assert state["refreshed"] == 1
    assert state["attempts"] == 3
    assert sleeps == [0.2]


@pytest.mark.unit
def test_emit_provider_requires_credentials_and_parses_mock_granule(tmp_path: Path) -> None:
    no_cred_provider = EmitProvider(
        Settings(
            _env_file=None,
            data_dir=tmp_path,
            earthdata_token="",
            earthdata_username="",
            earthdata_password="",
        )
    )
    req = SceneSearchRequest(
        sensor="emit",
        aoi=AOIInput(bbox=(78.9, 21.0, 79.1, 21.2)),
        start_date=date(2024, 1, 1),
        end_date=date(2025, 1, 1),
    )
    with pytest.raises(MissingCredentialsError):
        no_cred_provider.search(req)

    mock_granule = {
        "umm": {
            "GranuleUR": "EMIT_L2A_RFL_001_20240215T061200_2404604_001",
            "TemporalExtent": {
                "RangeDateTime": {"BeginningDateTime": "2024-02-15T06:12:00Z"}
            },
            "CloudCover": 5.0,
            "SpatialExtent": {
                "HorizontalSpatialDomain": {
                    "Geometry": {
                        "GPolygons": [
                            {
                                "Boundary": {
                                    "Points": [
                                        {"Longitude": 78.7, "Latitude": 20.8},
                                        {"Longitude": 79.3, "Latitude": 20.8},
                                        {"Longitude": 79.3, "Latitude": 21.4},
                                        {"Longitude": 78.7, "Latitude": 21.4},
                                    ]
                                }
                            }
                        ]
                    }
                }
            },
            "RelatedUrls": [
                {
                    "Type": "GET DATA",
                    "URL": "https://data.lpdaac.earthdatacloud.nasa.gov/EMIT_L2A_RFL_001_20240215T061200.nc?token=secret",
                }
            ],
        }
    }
    ok_provider = EmitProvider(
        Settings(_env_file=None, data_dir=tmp_path, earthdata_token="test-token"),
        login_fn=lambda **_kw: None,
        search_datasets_fn=lambda **_kw: [
            {"meta": {"concept-id": "C2408750690-LPCLOUD"}, "umm": {"Version": "001"}}
        ],
        search_data_fn=lambda **_kw: [mock_granule],
    )
    records, next_tok = ok_provider.search(req)
    assert next_tok is None
    assert len(records) == 1
    assert records[0].sensor == "emit"
    assert records[0].fully_covers_aoi is True
    assert "token=secret" not in records[0].assets[0].href_sanitized
