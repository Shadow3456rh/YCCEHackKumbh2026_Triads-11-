"""NASA EMIT L2A Reflectance acquisition provider via earthaccess (NASA LP DAAC)."""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import earthaccess
import xarray as xr

from app.config import Settings
from app.providers.base import (
    AcquisitionProvider,
    MissingCredentialsError,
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

EMIT_HANDBOOK_COLLECTION = "C2408750690-LPCLOUD"
EMIT_SHORT_NAME = "EMITL2ARFL"
EMIT_NATIVE_RESOLUTION_M = 60.0


def _ring_from_granule(granule: Any) -> dict[str, Any] | None:
    try:
        umm = granule.get("umm", {}) if isinstance(granule, dict) else getattr(granule, "umm", {})
        spatial = umm.get("SpatialExtent", {}).get("HorizontalSpatialDomain", {})
        polygons = spatial.get("Geometry", {}).get("GPolygons", [])
        if not polygons:
            return None
        rings = []
        for poly in polygons:
            pts = poly.get("Boundary", {}).get("Points", [])
            coords = [[float(p["Longitude"]), float(p["Latitude"])] for p in pts]
            if coords and coords[0] != coords[-1]:
                coords.append(coords[0])
            if len(coords) >= 4:
                rings.append(coords)
        if not rings:
            return None
        return {"type": "Polygon", "coordinates": rings}
    except Exception:
        return None


def _granule_ur(granule: Any) -> str:
    if isinstance(granule, dict):
        umm = granule.get("umm", {})
        meta = granule.get("meta", {})
        return str(umm.get("GranuleUR") or meta.get("native-id") or "EMIT_GRANULE")
    umm = getattr(granule, "umm", {}) or {}
    meta = getattr(granule, "meta", {}) or {}
    return str(umm.get("GranuleUR") or meta.get("native-id") or "EMIT_GRANULE")


def _granule_time(granule: Any) -> datetime:
    umm = granule.get("umm", {}) if isinstance(granule, dict) else getattr(granule, "umm", {})
    temporal = umm.get("TemporalExtent", {}).get("RangeDateTime", {})
    raw = temporal.get("BeginningDateTime") or temporal.get("EndingDateTime")
    if isinstance(raw, str) and raw:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    return datetime.now(UTC)


def _granule_cloud_cover(granule: Any) -> float | None:
    umm = granule.get("umm", {}) if isinstance(granule, dict) else getattr(granule, "umm", {})
    cloud = umm.get("CloudCover")
    if cloud is not None:
        return max(0.0, min(100.0, float(cloud)))
    return None


def _granule_data_links(granule: Any) -> list[str]:
    if hasattr(granule, "data_links") and callable(granule.data_links):
        links = granule.data_links()
        return [str(u) for u in links if u]
    umm = granule.get("umm", {}) if isinstance(granule, dict) else getattr(granule, "umm", {})
    urls = umm.get("RelatedUrls", [])
    result: list[str] = []
    for entry in urls:
        if entry.get("Type") in {"GET DATA", "GET DATA VIA DIRECT ACCESS"} and entry.get("URL"):
            result.append(str(entry["URL"]))
    return result


def _classify_emit_asset(url: str) -> str:
    # Inspect only the filename — NASA LP DAAC parent directories contain
    # EMIT_L2A_RFL_001_... even for MASK and RFLUNCERT files.
    name = _filename_from_url(url).lower()
    if "_rfluncert_" in name:
        return "EMIT_L2A_RFLUNCERT"
    if "_mask_" in name:
        return "EMIT_L2A_MASK"
    if "_rfl_" in name and "uncert" not in name:
        return "EMIT_L2A_RFL"
    return Path(sanitize_url(url)).stem


def _filename_from_url(url: str) -> str:
    return Path(urlsplit(url).path).name


def _select_required_emit_links(granule: Any) -> list[str]:
    """Keep only EMIT reflectance and quality mask NetCDF files.

    Skips ``EMIT_L2A_RFLUNCERT`` (~1.5–1.8 GB per granule) because the
    normalizer and spectral pipeline only read ``RFL`` and ``MASK``.
    """
    nc_links = [
        link
        for link in _granule_data_links(granule)
        if _filename_from_url(link).lower().endswith(".nc")
    ]
    required = [
        link
        for link in nc_links
        if _classify_emit_asset(link) in {"EMIT_L2A_RFL", "EMIT_L2A_MASK"}
    ]
    if required:
        # Preserve deterministic order: MASK (small) first, then RFL (large).
        return sorted(required, key=lambda u: 0 if _classify_emit_asset(u) == "EMIT_L2A_MASK" else 1)
    return [link for link in nc_links if "rfluncert" not in link.lower()]


def _format_bytes_mb(num_bytes: int) -> str:
    return f"{num_bytes / (1024 * 1024):.0f} MB"


def _granule_to_scene_record(
    granule: Any,
    *,
    collection_id: str,
    version: str,
    pipeline_version: str,
    aoi: AOIInput | None = None,
) -> SceneRecord:
    granule_id = _granule_ur(granule)
    acquired_at = _granule_time(granule)
    footprint = _ring_from_granule(granule) or {
        "type": "Polygon",
        "coordinates": [
            [
                [-180.0, -90.0],
                [180.0, -90.0],
                [180.0, 90.0],
                [-180.0, 90.0],
                [-180.0, -90.0],
            ]
        ],
    }
    coords = footprint["coordinates"][0]
    lons = [pt[0] for pt in coords]
    lats = [pt[1] for pt in coords]
    bbox = (float(min(lons)), float(min(lats)), float(max(lons)), float(max(lats)))

    cloud_pct = _granule_cloud_cover(granule)
    aoi_coverage_pct: float | None = None
    fully_covers_aoi: bool | None = None
    if aoi is not None:
        aoi_coverage_pct, fully_covers_aoi = compute_aoi_coverage(footprint, aoi)

    links = _granule_data_links(granule)
    assets: list[AssetReference] = []
    for idx, link in enumerate(links):
        clean_link = sanitize_url(link)
        if not clean_link.lower().endswith(".nc"):
            continue
        band_id = _classify_emit_asset(clean_link)
        assets.append(
            AssetReference(
                band_id=band_id,
                asset_key=f"nc_{idx}_{band_id.lower()}",
                href_sanitized=clean_link,
                media_type="application/x-netcdf",
                native_resolution_m=EMIT_NATIVE_RESOLUTION_M,
                local_path=None,
                present=False,
            )
        )

    warnings: list[str] = []
    if fully_covers_aoi is False:
        warnings.append(
            f"EMIT swath covers {aoi_coverage_pct:.1f}% of requested AOI (partial coverage)."
        )

    return SceneRecord(
        scene_id=f"emit:{granule_id}",
        sensor="emit",
        product=EMIT_SHORT_NAME,
        version=version,
        source_item_id=granule_id,
        collection_id=collection_id,
        acquisition_mode="live",
        acquired_at=acquired_at,
        ingested_at=datetime.now(UTC),
        footprint_geojson=footprint,
        bbox=bbox,
        crs="EPSG:4326 (GLT swath)",
        cloud_cover_pct=cloud_pct,
        aoi_coverage_pct=aoi_coverage_pct,
        fully_covers_aoi=fully_covers_aoi,
        native_resolutions={"reflectance": EMIT_NATIVE_RESOLUTION_M},
        bands=["EMIT_L2A_285_BANDS (~380-2500 nm)"],
        assets=assets,
        local_artifact_ids=[],
        manifest_path=None,
        status="partial_coverage" if fully_covers_aoi is False else "discovered",
        quality_warnings=warnings,
        pipeline_version=pipeline_version,
    )


class EmitProvider(AcquisitionProvider):
    """NASA EMIT L2A Reflectance catalog discovery and NetCDF retrieval via earthaccess."""

    sensor_name = "emit"
    collection_id = EMIT_HANDBOOK_COLLECTION

    def __init__(
        self,
        settings: Settings,
        *,
        login_fn: Callable[..., Any] | None = None,
        search_datasets_fn: Callable[..., list[Any]] | None = None,
        search_data_fn: Callable[..., list[Any]] | None = None,
        download_fn: Callable[..., list[str]] | None = None,
    ) -> None:
        self._settings = settings
        self._login_fn = login_fn or earthaccess.login
        self._search_datasets_fn = search_datasets_fn or earthaccess.search_datasets
        self._search_data_fn = search_data_fn or earthaccess.search_data
        self._download_fn = download_fn or earthaccess.download
        self._uses_custom_download_fn = download_fn is not None

    def _ensure_authenticated(self) -> None:
        creds = self._settings.credentials_configured()
        if not creds["earthdata"]:
            raise MissingCredentialsError(
                "NASA Earthdata credentials not configured in environment (.env). "
                "Set EARTHDATA_TOKEN or EARTHDATA_USERNAME/EARTHDATA_PASSWORD for EMIT L2A access."
            )
        if self._settings.earthdata_token:
            os.environ["EARTHDATA_TOKEN"] = self._settings.earthdata_token
        if self._settings.earthdata_username:
            os.environ["EARTHDATA_USERNAME"] = self._settings.earthdata_username
        if self._settings.earthdata_password:
            os.environ["EARTHDATA_PASSWORD"] = self._settings.earthdata_password

        try:
            auth = self._login_fn(strategy="environment", persist=False)
            if auth is not None and hasattr(auth, "authenticated") and not auth.authenticated:
                raise MissingCredentialsError(
                    "NASA Earthdata authentication failed with configured credentials.",
                    error_code="EARTHDATA_AUTH_FAILED",
                )
        except ProviderError:
            raise
        except Exception as exc:
            raise ProviderUnavailableError(
                f"Earthdata login failed: {exc}",
                error_code="EARTHDATA_AUTH_ERROR",
                retryable=False,
            ) from exc

    def _resolve_collection(self) -> tuple[str, str]:
        """Inspect official collection concept ID and select supported EMIT L2A version."""
        try:
            datasets = self._search_datasets_fn(concept_id=EMIT_HANDBOOK_COLLECTION)
            if datasets:
                item = datasets[0]
                umm = item.get("umm", {}) if isinstance(item, dict) else getattr(item, "umm", {})
                meta = (
                    item.get("meta", {})
                    if isinstance(item, dict)
                    else getattr(item, "meta", {})
                )
                cid = str(meta.get("concept-id") or EMIT_HANDBOOK_COLLECTION)
                ver = str(umm.get("Version") or "001")
                return cid, ver

            fallback = self._search_datasets_fn(short_name=EMIT_SHORT_NAME)
            if fallback:
                item = fallback[0]
                umm = item.get("umm", {}) if isinstance(item, dict) else getattr(item, "umm", {})
                meta = (
                    item.get("meta", {})
                    if isinstance(item, dict)
                    else getattr(item, "meta", {})
                )
                cid = str(meta.get("concept-id") or EMIT_HANDBOOK_COLLECTION)
                ver = str(umm.get("Version") or "001")
                return cid, ver
        except Exception:
            pass
        return EMIT_HANDBOOK_COLLECTION, "001"

    def search(self, request: SceneSearchRequest) -> tuple[list[SceneRecord], str | None]:
        self._ensure_authenticated()
        collection_id, version = self._resolve_collection()
        offset = int(request.page_token) if request.page_token else 0
        bbox = request.aoi.to_bbox()
        temporal = (
            f"{request.start_date.isoformat()}T00:00:00Z",
            f"{request.end_date.isoformat()}T23:59:59Z",
        )

        def _do_search() -> list[Any]:
            try:
                kwargs: dict[str, Any] = {
                    "concept_id": collection_id,
                    "bounding_box": bbox,
                    "temporal": temporal,
                    "count": offset + request.limit + 1,
                }
                if request.max_cloud_cover is not None:
                    kwargs["cloud_cover"] = (0, request.max_cloud_cover)
                return list(self._search_data_fn(**kwargs))
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderUnavailableError(
                    f"NASA EMIT CMR search failed: {exc}",
                    error_code="EMIT_SEARCH_FAILED",
                ) from exc

        granules = retry_with_backoff(_do_search, max_attempts=3)
        page_granules = granules[offset : offset + request.limit]
        next_token = str(offset + request.limit) if len(granules) > offset + request.limit else None

        records = [
            _granule_to_scene_record(
                g,
                collection_id=collection_id,
                version=version,
                pipeline_version=self._settings.pipeline_version,
                aoi=request.aoi,
            )
            for g in page_granules
        ]
        return records, next_token

    def _find_granule(self, source_item_id: str) -> tuple[Any, str, str]:
        self._ensure_authenticated()
        collection_id, version = self._resolve_collection()

        def _lookup() -> list[Any]:
            try:
                return list(
                    self._search_data_fn(
                        concept_id=collection_id,
                        granule_name=f"*{source_item_id}*",
                        count=5,
                    )
                )
            except Exception as exc:
                raise ProviderUnavailableError(
                    f"NASA EMIT granule lookup failed: {exc}",
                    error_code="EMIT_LOOKUP_FAILED",
                ) from exc

        results = retry_with_backoff(_lookup, max_attempts=3)
        for g in results:
            if _granule_ur(g) == source_item_id:
                return g, collection_id, version
        if results:
            return results[0], collection_id, version
        raise ProviderError(
            f"NASA EMIT granule '{source_item_id}' not found in '{collection_id}'.",
            error_code="SCENE_NOT_FOUND",
            retryable=False,
        )

    def get_scene(self, source_item_id: str, aoi: AOIInput | None = None) -> SceneRecord:
        granule, collection_id, version = self._find_granule(source_item_id)
        return _granule_to_scene_record(
            granule,
            collection_id=collection_id,
            version=version,
            pipeline_version=self._settings.pipeline_version,
            aoi=aoi,
        )

    def _stream_download_emit_urls(
        self,
        urls: list[str],
        scene_dir: Path,
        progress_cb: Callable[[int, int, str], None] | None = None,
    ) -> list[Path]:
        """Stream-download required EMIT NetCDF files in parallel with live byte progress."""
        session_factory = getattr(earthaccess, "get_requests_https_session", None)
        if not callable(session_factory):
            raise RuntimeError("earthaccess.get_requests_https_session unavailable")

        # Probe sizes & reuse complete files; stream remaining files concurrently.
        started = time.monotonic()
        lock = threading.Lock()
        bytes_by_file: dict[str, int] = {}
        totals_by_file: dict[str, int] = {}
        last_report = [0.0]

        def _emit_progress(force: bool = False) -> None:
            if progress_cb is None:
                return
            now = time.monotonic()
            if not force and (now - last_report[0]) < 1.0:
                return
            last_report[0] = now
            done_bytes = sum(bytes_by_file.values())
            total_bytes = sum(totals_by_file.values())
            elapsed = max(0.1, now - started)
            rate_mb = (done_bytes / (1024 * 1024)) / elapsed
            if total_bytes > 0:
                pct_done = max(1, min(1000, int(round((done_bytes / total_bytes) * 1000))))
                label = (
                    f"raw:Downloading EMIT reflectance & mask "
                    f"({_format_bytes_mb(done_bytes)} / {_format_bytes_mb(total_bytes)} · "
                    f"{rate_mb:.1f} MB/s)"
                )
                progress_cb(pct_done, 1000, label)
            else:
                label = (
                    f"raw:Downloading EMIT reflectance & mask "
                    f"({_format_bytes_mb(done_bytes)} · {rate_mb:.1f} MB/s)"
                )
                progress_cb(min(900, max(50, int(done_bytes // (1024 * 1024)))), 1000, label)

        def _download_one(url: str) -> Path:
            filename = _filename_from_url(url)
            dest = scene_dir / filename
            if dest.exists() and dest.stat().st_size > 0:
                size = dest.stat().st_size
                with lock:
                    bytes_by_file[filename] = size
                    totals_by_file[filename] = size
                _emit_progress(force=True)
                return dest

            part = scene_dir / f"{filename}.part"
            session = session_factory()
            try:
                existing_part = part.stat().st_size if part.exists() else 0
                headers = {"Range": f"bytes={existing_part}-"} if existing_part > 0 else {}
                with session.get(
                    url,
                    stream=True,
                    allow_redirects=True,
                    headers=headers,
                    timeout=(15, 90),
                ) as resp:
                    resp.raise_for_status()
                    resuming = resp.status_code == 206 and existing_part > 0
                    content_len = int(resp.headers.get("Content-Length") or 0)
                    total_for_file = (existing_part + content_len) if resuming else content_len
                    downloaded_for_file = existing_part if resuming else 0
                    with lock:
                        bytes_by_file[filename] = downloaded_for_file
                        if total_for_file > 0:
                            totals_by_file[filename] = total_for_file
                    _emit_progress(force=True)

                    mode = "ab" if resuming else "wb"
                    with part.open(mode) as fh:
                        for chunk in resp.iter_content(chunk_size=4 * 1024 * 1024):
                            if not chunk:
                                continue
                            fh.write(chunk)
                            downloaded_for_file += len(chunk)
                            with lock:
                                bytes_by_file[filename] = downloaded_for_file
                            _emit_progress()
                os.replace(part, dest)
                with lock:
                    final_size = dest.stat().st_size
                    bytes_by_file[filename] = final_size
                    totals_by_file[filename] = max(totals_by_file.get(filename, 0), final_size)
                _emit_progress(force=True)
                return dest
            finally:
                close_fn = getattr(session, "close", None)
                if callable(close_fn):
                    close_fn()

        max_workers = max(1, min(2, len(urls)))
        with ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="emit-dl") as pool:
            futures = [pool.submit(_download_one, url) for url in urls]
            return [fut.result() for fut in futures]

    def _download_with_size_monitor(
        self,
        targets: list[Any],
        scene_dir: Path,
        progress_cb: Callable[[int, int, str], None] | None = None,
    ) -> list[str]:
        """Fallback earthaccess.download wrapper that reports live MB written to disk."""
        stop_evt = threading.Event()
        started = time.monotonic()

        def _monitor() -> None:
            while not stop_evt.wait(1.5):
                if progress_cb is None:
                    return
                total_bytes = sum(
                    p.stat().st_size
                    for p in scene_dir.glob("*.nc*")
                    if "rfluncert" not in p.name.lower()
                )
                elapsed = max(0.1, time.monotonic() - started)
                rate_mb = (total_bytes / (1024 * 1024)) / elapsed
                # Use conservative 1.8 GB reference until exact size is known.
                est_total = max(total_bytes + 1, int(1850 * 1024 * 1024))
                pct = max(50, min(920, int(round((total_bytes / est_total) * 1000))))
                progress_cb(
                    pct,
                    1000,
                    f"raw:Downloading EMIT reflectance & mask "
                    f"({_format_bytes_mb(total_bytes)} · {rate_mb:.1f} MB/s)",
                )

        monitor = threading.Thread(target=_monitor, daemon=True, name="emit-dl-mon")
        monitor.start()
        try:
            return [str(p) for p in self._download_fn(targets, local_path=str(scene_dir))]
        finally:
            stop_evt.set()
            monitor.join(timeout=1.0)

    def fetch_aoi(
        self,
        source_item_id: str,
        aoi: AOIInput,
        output_dir: Path,
        bands: list[str] | None = None,
        progress_cb: Callable[[int, int, str], None] | None = None,
    ) -> SceneRecord:
        del bands
        if progress_cb is not None:
            progress_cb(10, 1000, "raw:Finding NASA EMIT granule & skipping unused uncertainty file…")
        granule, collection_id, version = self._find_granule(source_item_id)
        record = _granule_to_scene_record(
            granule,
            collection_id=collection_id,
            version=version,
            pipeline_version=self._settings.pipeline_version,
            aoi=aoi,
        )

        digest = aoi_hash(aoi)
        scene_dir = output_dir / "emit" / source_item_id
        scene_dir.mkdir(parents=True, exist_ok=True)

        selected_links = _select_required_emit_links(granule)
        expected_names = {_filename_from_url(u) for u in selected_links}
        existing_nc = sorted(
            p
            for p in scene_dir.glob("*.nc")
            if p.is_file() and p.stat().st_size > 0 and "rfluncert" not in p.name.lower()
        )
        has_existing_rfl = any(
            "_rfl_" in p.name.lower() and "uncert" not in p.name.lower() for p in existing_nc
        )
        all_expected_present = bool(expected_names) and expected_names.issubset(
            {p.name for p in existing_nc}
        )

        downloaded_paths: list[Path]
        if has_existing_rfl and (all_expected_present or not expected_names):
            downloaded_paths = existing_nc
        elif self._uses_custom_download_fn:
            targets: list[Any] = selected_links if selected_links else [granule]

            def _download_custom() -> list[str]:
                try:
                    return [str(p) for p in self._download_fn(targets, local_path=str(scene_dir))]
                except Exception as exc:
                    raise ProviderUnavailableError(
                        f"NASA EMIT NetCDF download failed: {exc}",
                        error_code="EMIT_DOWNLOAD_FAILED",
                    ) from exc

            downloaded_paths = [Path(p) for p in retry_with_backoff(_download_custom, max_attempts=3)]
        else:
            def _download_fast() -> list[Path]:
                if selected_links:
                    try:
                        return self._stream_download_emit_urls(
                            selected_links,
                            scene_dir,
                            progress_cb=progress_cb,
                        )
                    except ProviderError:
                        raise
                    except Exception:
                        # Fall back to earthaccess.download on filtered URLs (still skips RFLUNCERT).
                        try:
                            return [
                                Path(p)
                                for p in self._download_with_size_monitor(
                                    selected_links,
                                    scene_dir,
                                    progress_cb=progress_cb,
                                )
                            ]
                        except Exception as exc:
                            raise ProviderUnavailableError(
                                f"NASA EMIT NetCDF download failed: {exc}",
                                error_code="EMIT_DOWNLOAD_FAILED",
                            ) from exc
                try:
                    return [
                        Path(p)
                        for p in self._download_with_size_monitor(
                            [granule],
                            scene_dir,
                            progress_cb=progress_cb,
                        )
                    ]
                except Exception as exc:
                    raise ProviderUnavailableError(
                        f"NASA EMIT NetCDF download failed: {exc}",
                        error_code="EMIT_DOWNLOAD_FAILED",
                    ) from exc

            downloaded_paths = retry_with_backoff(_download_fast, max_attempts=3)

        # Inspect reflectance NetCDF metadata (wavelength count & GLT/location presence).
        wavelength_count: int | None = None
        has_glt = False
        rfl_files = [
            p
            for p in downloaded_paths
            if "_rfl_" in p.name.lower() and "uncert" not in p.name.lower()
        ]
        inspect_target = (
            rfl_files[0]
            if rfl_files
            else (downloaded_paths[0] if downloaded_paths else None)
        )
        if inspect_target is not None and inspect_target.exists():
            try:
                with xr.open_dataset(inspect_target) as root_ds:
                    if "bands" in root_ds.sizes:
                        wavelength_count = int(root_ds.sizes["bands"])
                with xr.open_dataset(inspect_target, group="sensor_band_parameters") as bp_ds:
                    if "wavelengths" in bp_ds:
                        wavelength_count = int(bp_ds["wavelengths"].size)
                with xr.open_dataset(inspect_target, group="location") as loc_ds:
                    has_glt = any(k in loc_ds for k in ("glt_x", "glt_y", "lat", "lon"))
            except Exception:
                pass

        updated_assets: list[AssetReference] = []
        by_name = {p.name: p for p in downloaded_paths}
        for asset in record.assets:
            filename = Path(asset.href_sanitized).name
            matched = by_name.get(filename)
            updated_assets.append(
                asset.model_copy(
                    update={
                        "local_path": str(matched.resolve()) if matched else None,
                        "present": matched is not None and matched.exists(),
                    }
                )
            )

        manifest_dir = scene_dir / digest
        manifest_dir.mkdir(parents=True, exist_ok=True)
        manifest_path = manifest_dir / "manifest.json"
        band_summary = (
            [f"EMIT_L2A_{wavelength_count}_BANDS"]
            if wavelength_count
            else record.bands
        )
        warnings = list(record.quality_warnings)
        if not has_glt and downloaded_paths:
            warnings.append("EMIT location/GLT group not detected during quick header inspection.")

        final_status = "fetched_raw" if record.fully_covers_aoi is not False else "partial_coverage"
        if progress_cb is not None:
            progress_cb(1000, 1000, "raw:EMIT reflectance & mask ready")
        updated_record = record.model_copy(
            update={
                "bands": band_summary,
                "assets": updated_assets,
                "local_artifact_ids": [f"emit/{source_item_id}/{p.name}" for p in downloaded_paths],
                "manifest_path": str(manifest_path.resolve()),
                "status": final_status,
                "quality_warnings": warnings,
                "ingested_at": datetime.now(UTC),
            }
        )
        manifest_path.write_text(
            json.dumps(updated_record.model_dump(mode="json"), indent=2),
            encoding="utf-8",
        )
        return updated_record
