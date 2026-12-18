"""Sentinel-2 L2A acquisition provider via Microsoft Planetary Computer STAC + COG windowing."""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import planetary_computer
import pyproj
import pystac
import pystac_client
import rasterio
from rasterio.windows import Window, from_bounds

from app.config import Settings
from app.providers.base import (
    FAST_GDAL_COG_ENV,
    AcquisitionProvider,
    ExpiredTokenError,
    MissingRequiredBandsError,
    ProgressCallback,
    ProviderError,
    ProviderUnavailableError,
    aoi_hash,
    compute_aoi_coverage,
    retry_with_backoff,
    sanitize_url,
)
from app.schemas.scenes import (
    AOIInput,
    AssetReference,
    SceneRecord,
    SceneSearchRequest,
)

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"
SENTINEL2_COLLECTION = "sentinel-2-l2a"

# Authoritative L2A layers: 12 spectral bands + SCL (no B10 cirrus band in L2A).
SENTINEL2_REQUIRED_BANDS: tuple[str, ...] = (
    "B01",
    "B02",
    "B03",
    "B04",
    "B05",
    "B06",
    "B07",
    "B08",
    "B8A",
    "B09",
    "B11",
    "B12",
    "SCL",
)

SENTINEL2_NATIVE_RESOLUTIONS_M: dict[str, float] = {
    "B01": 60.0,
    "B02": 10.0,
    "B03": 10.0,
    "B04": 10.0,
    "B05": 20.0,
    "B06": 20.0,
    "B07": 20.0,
    "B08": 10.0,
    "B8A": 20.0,
    "B09": 60.0,
    "B11": 20.0,
    "B12": 20.0,
    "SCL": 20.0,
}


def _resolve_asset_band_map(item: pystac.Item) -> dict[str, tuple[str, pystac.Asset]]:
    """Map canonical Sentinel-2 L2A bands from actual STAC asset metadata."""
    band_map: dict[str, tuple[str, pystac.Asset]] = {}
    required_set = set(SENTINEL2_REQUIRED_BANDS)

    for asset_key, asset in item.assets.items():
        if asset_key in required_set and asset_key not in band_map:
            band_map[asset_key] = (asset_key, asset)
            continue

        eo_bands = asset.extra_fields.get("eo:bands")
        if isinstance(eo_bands, list):
            for band_meta in eo_bands:
                if not isinstance(band_meta, dict):
                    continue
                name = str(band_meta.get("name", "")).upper()
                if name in required_set and name not in band_map:
                    band_map[name] = (asset_key, asset)

    missing = [b for b in SENTINEL2_REQUIRED_BANDS if b not in band_map]
    if missing:
        raise MissingRequiredBandsError(
            f"Sentinel-2 item '{item.id}' missing required L2A layers: {', '.join(missing)}"
        )

    return band_map


def _parse_item_crs(item: pystac.Item) -> str | None:
    epsg = item.properties.get("proj:epsg")
    if epsg is not None:
        return f"EPSG:{epsg}"
    proj_code = item.properties.get("proj:code")
    if isinstance(proj_code, str) and proj_code.strip():
        return proj_code.strip()
    return None


def _item_to_scene_record(
    item: pystac.Item,
    *,
    pipeline_version: str,
    aoi: AOIInput | None = None,
) -> SceneRecord:
    band_map = _resolve_asset_band_map(item)

    acquired_at = item.datetime or datetime.now(UTC)
    if acquired_at.tzinfo is None:
        acquired_at = acquired_at.replace(tzinfo=UTC)

    footprint = item.geometry or {
        "type": "Polygon",
        "coordinates": [
            [
                [item.bbox[0], item.bbox[1]],
                [item.bbox[2], item.bbox[1]],
                [item.bbox[2], item.bbox[3]],
                [item.bbox[0], item.bbox[3]],
                [item.bbox[0], item.bbox[1]],
            ]
        ],
    }

    raw_bbox = item.bbox or [-180.0, -90.0, 180.0, 90.0]
    bbox = (
        float(raw_bbox[0]),
        float(raw_bbox[1]),
        float(raw_bbox[2]),
        float(raw_bbox[3]),
    )

    cloud_cover = item.properties.get("eo:cloud_cover")
    cloud_cover_pct = float(cloud_cover) if cloud_cover is not None else None

    aoi_coverage_pct: float | None = None
    fully_covers_aoi: bool | None = None
    if aoi is not None:
        aoi_coverage_pct, fully_covers_aoi = compute_aoi_coverage(footprint, aoi)

    warnings: list[str] = []
    if cloud_cover_pct is not None and cloud_cover_pct > 20.0:
        warnings.append(
            f"Scene-average cloud cover is {cloud_cover_pct:.1f}% (hint only; pixel SCL required)."
        )
    if fully_covers_aoi is False:
        warnings.append(
            f"Scene footprint covers {aoi_coverage_pct:.1f}% of requested AOI (partial coverage)."
        )

    assets: list[AssetReference] = []
    for band_id in SENTINEL2_REQUIRED_BANDS:
        asset_key, asset = band_map[band_id]
        assets.append(
            AssetReference(
                band_id=band_id,
                asset_key=asset_key,
                href_sanitized=sanitize_url(asset.href),
                media_type=asset.media_type,
                native_resolution_m=SENTINEL2_NATIVE_RESOLUTIONS_M.get(band_id),
                local_path=None,
                present=False,
            )
        )

    product = str(item.properties.get("s2:product_type") or "S2MSI2A")
    version = str(item.properties.get("s2:processing_baseline") or "05.00")

    return SceneRecord(
        scene_id=f"sentinel2:{item.id}",
        sensor="sentinel2",
        product=product,
        version=version,
        source_item_id=item.id,
        collection_id=item.collection_id or SENTINEL2_COLLECTION,
        acquisition_mode="live",
        acquired_at=acquired_at,
        ingested_at=datetime.now(UTC),
        footprint_geojson=footprint,
        bbox=bbox,
        crs=_parse_item_crs(item),
        cloud_cover_pct=cloud_cover_pct,
        aoi_coverage_pct=aoi_coverage_pct,
        fully_covers_aoi=fully_covers_aoi,
        native_resolutions=dict(SENTINEL2_NATIVE_RESOLUTIONS_M),
        bands=list(SENTINEL2_REQUIRED_BANDS),
        assets=assets,
        local_artifact_ids=[],
        manifest_path=None,
        status="partial_coverage" if fully_covers_aoi is False else "discovered",
        quality_warnings=warnings,
        pipeline_version=pipeline_version,
    )


def _is_expired_token_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(tok in msg for tok in ("401", "403", "forbidden", "expired", "signature"))


class Sentinel2Provider(AcquisitionProvider):
    """Planetary Computer Sentinel-2 L2A STAC search and bounded COG window reader."""

    sensor_name = "sentinel2"
    collection_id = SENTINEL2_COLLECTION

    def __init__(
        self,
        settings: Settings,
        *,
        stac_url: str = STAC_URL,
        client_factory: Callable[[str], Any] | None = None,
        sign_fn: Callable[[pystac.Item], pystac.Item] | None = None,
    ) -> None:
        self._settings = settings
        self._stac_url = stac_url
        self._client_factory = client_factory or pystac_client.Client.open
        self._sign_fn = sign_fn or planetary_computer.sign

    def _open_client(self) -> Any:
        try:
            return self._client_factory(self._stac_url)
        except Exception as exc:
            raise ProviderUnavailableError(
                f"Failed to connect to Planetary Computer STAC: {exc}",
                error_code="STAC_CONNECTION_FAILED",
            ) from exc

    def search(self, request: SceneSearchRequest) -> tuple[list[SceneRecord], str | None]:
        offset = int(request.page_token) if request.page_token else 0
        dt_range = (
            f"{request.start_date.isoformat()}T00:00:00Z/"
            f"{request.end_date.isoformat()}T23:59:59Z"
        )
        query_filter: dict[str, Any] | None = None
        if request.max_cloud_cover is not None:
            query_filter = {"eo:cloud_cover": {"lte": request.max_cloud_cover}}

        def _do_search() -> list[pystac.Item]:
            try:
                client = self._open_client()
                search = client.search(
                    collections=[self.collection_id],
                    intersects=request.aoi.to_geojson(),
                    datetime=dt_range,
                    query=query_filter,
                    sortby=[{"field": "properties.datetime", "direction": "desc"}],
                    max_items=offset + request.limit + 1,
                )
                return list(search.items())
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderUnavailableError(
                    f"Sentinel-2 STAC search failed: {exc}",
                    error_code="STAC_SEARCH_FAILED",
                ) from exc

        all_items = retry_with_backoff(_do_search, max_attempts=3)
        page_items = all_items[offset : offset + request.limit]
        next_token = (
            str(offset + request.limit)
            if len(all_items) > offset + request.limit
            else None
        )

        records: list[SceneRecord] = []
        for item in page_items:
            records.append(
                _item_to_scene_record(
                    item,
                    pipeline_version=self._settings.pipeline_version,
                    aoi=request.aoi,
                )
            )
        return records, next_token

    def _fetch_stac_item(self, source_item_id: str) -> pystac.Item:
        def _get() -> pystac.Item:
            try:
                client = self._open_client()
                search = client.search(
                    collections=[self.collection_id],
                    ids=[source_item_id],
                    max_items=1,
                )
                items = list(search.items())
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderUnavailableError(
                    f"Sentinel-2 item lookup failed: {exc}",
                    error_code="STAC_LOOKUP_FAILED",
                ) from exc
            if not items:
                raise ProviderError(
                    f"Sentinel-2 item '{source_item_id}' not found in '{self.collection_id}'.",
                    error_code="SCENE_NOT_FOUND",
                    retryable=False,
                )
            return items[0]

        return retry_with_backoff(_get, max_attempts=3)

    def get_scene(self, source_item_id: str, aoi: AOIInput | None = None) -> SceneRecord:
        item = self._fetch_stac_item(source_item_id)
        return _item_to_scene_record(
            item,
            pipeline_version=self._settings.pipeline_version,
            aoi=aoi,
        )

    def _crop_band_cog(
        self,
        signed_href: str,
        aoi_bbox: tuple[float, float, float, float],
        dest_path: Path,
    ) -> str:
        """Perform a bounded HTTP COG range read and write cropped GeoTIFF."""
        env_opts = dict(FAST_GDAL_COG_ENV)
        try:
            with rasterio.Env(**env_opts):
                with rasterio.open(signed_href) as src:
                    if src.crs is None:
                        raise ProviderError(
                            "Remote Sentinel-2 COG lacks CRS metadata.",
                            error_code="MISSING_CRS",
                            retryable=False,
                        )
                    transformer = pyproj.Transformer.from_crs(
                        "EPSG:4326",
                        src.crs,
                        always_xy=True,
                    )
                    xs, ys = transformer.transform(
                        [aoi_bbox[0], aoi_bbox[2], aoi_bbox[0], aoi_bbox[2]],
                        [aoi_bbox[1], aoi_bbox[1], aoi_bbox[3], aoi_bbox[3]],
                    )
                    raw_win = from_bounds(min(xs), min(ys), max(xs), max(ys), src.transform)
                    full_win = Window(0, 0, src.width, src.height)
                    clamped = raw_win.intersection(full_win).round_offsets().round_lengths()
                    if clamped.width < 1 or clamped.height < 1:
                        raise ProviderError(
                            "Requested AOI does not overlap Sentinel-2 raster pixels.",
                            error_code="NO_PIXEL_OVERLAP",
                            retryable=False,
                        )
                    data = src.read(window=clamped)
                    out_transform = src.window_transform(clamped)
                    profile = src.profile.copy()
                    profile.update(
                        driver="GTiff",
                        height=int(clamped.height),
                        width=int(clamped.width),
                        transform=out_transform,
                        compress="deflate",
                        tiled=True,
                        blockxsize=min(256, max(16, (int(clamped.width) // 16) * 16 or 16)),
                        blockysize=min(256, max(16, (int(clamped.height) // 16) * 16 or 16)),
                    )
                    if (
                        profile["blockxsize"] > int(clamped.width)
                        or profile["blockysize"] > int(clamped.height)
                    ):
                        profile.pop("tiled", None)
                        profile.pop("blockxsize", None)
                        profile.pop("blockysize", None)

                    dest_path.parent.mkdir(parents=True, exist_ok=True)
                    tmp_path = dest_path.with_suffix(".tif.tmp")
                    with rasterio.open(tmp_path, "w", **profile) as dst:
                        dst.write(data)
                    os.replace(tmp_path, dest_path)
                    return str(src.crs)
        except ProviderError:
            raise
        except Exception as exc:
            if _is_expired_token_error(exc):
                raise ExpiredTokenError(f"Signed COG URL expired or denied: {exc}") from exc
            raise ProviderUnavailableError(
                f"Sentinel-2 COG windowed read failed: {exc}",
                error_code="COG_READ_FAILED",
                retryable=True,
            ) from exc

    def fetch_aoi(
        self,
        source_item_id: str,
        aoi: AOIInput,
        output_dir: Path,
        bands: list[str] | None = None,
        progress_cb: ProgressCallback | None = None,
    ) -> SceneRecord:
        item = self._fetch_stac_item(source_item_id)
        record = _item_to_scene_record(
            item,
            pipeline_version=self._settings.pipeline_version,
            aoi=aoi,
        )
        selected_bands = bands or list(SENTINEL2_REQUIRED_BANDS)
        invalid_bands = [b for b in selected_bands if b not in SENTINEL2_REQUIRED_BANDS]
        if invalid_bands:
            raise ProviderError(
                f"Unsupported Sentinel-2 L2A bands requested: {', '.join(invalid_bands)}",
                error_code="INVALID_BAND_SELECTION",
                retryable=False,
            )

        digest = aoi_hash(aoi)
        scene_dir = output_dir / "sentinel2" / source_item_id / digest
        scene_dir.mkdir(parents=True, exist_ok=True)
        aoi_bbox = aoi.to_bbox()

        sign_lock = threading.Lock()
        signed_state: dict[str, pystac.Item] = {"item": self._sign_fn(item)}

        def _get_signed_href(band_id: str) -> str:
            with sign_lock:
                current_map = _resolve_asset_band_map(signed_state["item"])
                return current_map[band_id][1].href

        def _refresh_signature() -> None:
            with sign_lock:
                signed_state["item"] = self._sign_fn(item)

        target_assets = [a for a in record.assets if a.band_id in selected_bands]
        total_bands = len(target_assets)
        completed_count = 0
        progress_lock = threading.Lock()
        detected_crs: str | None = record.crs
        cached_targets: list[AssetReference] = []
        download_targets: list[AssetReference] = []

        for asset_ref in target_assets:
            dest_file = scene_dir / f"{asset_ref.band_id}.tif"
            if dest_file.exists() and dest_file.stat().st_size > 0:
                cached_targets.append(asset_ref)
            else:
                download_targets.append(asset_ref)

        for asset_ref in cached_targets:
            dest_file = scene_dir / f"{asset_ref.band_id}.tif"
            if detected_crs is None:
                with rasterio.open(dest_file) as existing:
                    detected_crs = str(existing.crs) if existing.crs else None
            completed_count += 1
            if progress_cb is not None:
                progress_cb(completed_count, total_bands, f"{asset_ref.band_id} (cached)")

        if download_targets:
            max_workers = min(6, len(download_targets))

            def _worker(asset_ref: AssetReference) -> tuple[str, str]:
                dest_file = scene_dir / f"{asset_ref.band_id}.tif"

                def _download_one() -> str:
                    href = _get_signed_href(asset_ref.band_id)
                    return self._crop_band_cog(href, aoi_bbox, dest_file)

                band_crs = retry_with_backoff(
                    _download_one,
                    max_attempts=3,
                    base_delay_s=0.35,
                    on_expired_token=_refresh_signature,
                )
                return asset_ref.band_id, band_crs

            with ThreadPoolExecutor(
                max_workers=max_workers,
                thread_name_prefix="s2-band",
            ) as pool:
                futures = {pool.submit(_worker, a): a for a in download_targets}
                for fut in as_completed(futures):
                    band_id, band_crs = fut.result()
                    if detected_crs is None:
                        detected_crs = band_crs
                    with progress_lock:
                        completed_count += 1
                        done_now = completed_count
                    if progress_cb is not None:
                        progress_cb(done_now, total_bands, band_id)

        band_map_signed = _resolve_asset_band_map(signed_state["item"])
        updated_assets: list[AssetReference] = []
        artifact_ids: list[str] = []
        selected_set = set(selected_bands)
        for asset_ref in record.assets:
            if asset_ref.band_id not in selected_set:
                updated_assets.append(asset_ref)
                continue
            dest_file = scene_dir / f"{asset_ref.band_id}.tif"
            artifact_id = f"{source_item_id}/{digest}/{asset_ref.band_id}.tif"
            artifact_ids.append(artifact_id)
            updated_assets.append(
                asset_ref.model_copy(
                    update={
                        "local_path": str(dest_file.resolve()),
                        "present": True,
                        "href_sanitized": sanitize_url(band_map_signed[asset_ref.band_id][1].href),
                    }
                )
            )

        manifest_path = scene_dir / "manifest.json"
        final_status = "fetched_raw" if record.fully_covers_aoi is not False else "partial_coverage"
        updated_record = record.model_copy(
            update={
                "crs": detected_crs,
                "assets": updated_assets,
                "local_artifact_ids": artifact_ids,
                "manifest_path": str(manifest_path.resolve()),
                "status": final_status,
                "ingested_at": datetime.now(UTC),
            }
        )
        manifest_path.write_text(
            json.dumps(updated_record.model_dump(mode="json"), indent=2),
            encoding="utf-8",
        )
        return updated_record
