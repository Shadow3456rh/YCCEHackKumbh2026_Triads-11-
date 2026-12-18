"""Local orbital dataset validation and ingestion for Sentinel-2 L2A and NASA EMIT L2A."""

from __future__ import annotations

import hashlib
import json
import math
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import numpy as np
import pyproj
import rasterio
import xarray as xr
from pydantic import ValidationError
from rasterio.crs import CRS
from shapely.geometry import box, shape

from app.config import Settings
from app.providers.base import (
    MissingRequiredBandsError,
    ProviderError,
    compute_aoi_coverage,
    sanitize_url,
)
from app.providers.sentinel2 import (
    SENTINEL2_COLLECTION,
    SENTINEL2_NATIVE_RESOLUTIONS_M,
    SENTINEL2_REQUIRED_BANDS,
)
from app.schemas.local_import import EmitLocalManifest, Sentinel2LocalManifest
from app.schemas.scenes import AOIInput, AssetReference, SceneRecord, SensorType

_DISALLOWED_URL_SCHEMES = {"http", "https", "ftp", "ftps", "s3", "gs", "file", "az"}
_ALLOWED_UPLOAD_EXTENSIONS = {".tif", ".tiff", ".nc", ".json"}
_SENTINEL2_MANIFEST_CANDIDATES = (
    "manifest.json",
    "sentinel2-manifest.json",
    "stac-item.json",
    "item.json",
)
_EMIT_MANIFEST_CANDIDATES = ("emit-manifest.json", "manifest.json")


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _bbox_to_polygon(bbox: tuple[float, float, float, float]) -> dict[str, Any]:
    min_lon, min_lat, max_lon, max_lat = bbox
    return {
        "type": "Polygon",
        "coordinates": [
            [
                [min_lon, min_lat],
                [max_lon, min_lat],
                [max_lon, max_lat],
                [min_lon, max_lat],
                [min_lon, min_lat],
            ]
        ],
    }


def _safe_scene_filename(scene_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", scene_id)


def _reject_untrusted_reference(raw_ref: str, *, field_name: str) -> None:
    if "\x00" in raw_ref:
        raise ProviderError(
            f"Invalid null byte in '{field_name}'.",
            error_code="INVALID_PATH",
            retryable=False,
        )
    parsed = urlsplit(raw_ref.strip())
    if parsed.scheme.lower() in _DISALLOWED_URL_SCHEMES or "://" in raw_ref:
        raise ProviderError(
            f"Untrusted URL or remote scheme rejected in '{field_name}': {sanitize_url(raw_ref)}",
            error_code="UNTRUSTED_URL_REJECTED",
            retryable=False,
        )


def _ensure_within_roots(path: Path, roots: list[Path], *, error_code: str) -> Path:
    resolved = path.resolve()
    for root in roots:
        root_resolved = root.resolve()
        if resolved == root_resolved or resolved.is_relative_to(root_resolved):
            return resolved
    raise ProviderError(
        f"Path '{path}' is outside allowed local import roots.",
        error_code=error_code,
        retryable=False,
    )


def _resolve_child_file(base_dir: Path, rel_or_local: str, *, field_name: str) -> Path:
    _reject_untrusted_reference(rel_or_local, field_name=field_name)
    candidate = Path(rel_or_local)
    if candidate.is_absolute():
        resolved = candidate.resolve()
    else:
        resolved = (base_dir / candidate).resolve()
    base_resolved = base_dir.resolve()
    if not (resolved == base_resolved or resolved.is_relative_to(base_resolved)):
        raise ProviderError(
            f"Path traversal denied for '{field_name}': escapes '{base_dir.name}'.",
            error_code="PATH_ESCAPE_DENIED",
            retryable=False,
        )
    if not resolved.exists() or not resolved.is_file():
        raise ProviderError(
            f"Referenced local asset missing for '{field_name}': {resolved.name}",
            error_code="MISSING_LOCAL_ASSET",
            retryable=False,
        )
    return resolved


def _parse_utc_datetime(raw: object, *, context: str) -> datetime:
    if isinstance(raw, datetime):
        dt = raw
    elif isinstance(raw, str) and raw.strip():
        try:
            dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        except ValueError as exc:
            raise ProviderError(
                f"Invalid ISO-8601 timestamp in {context}: '{raw}'.",
                error_code="INVALID_ACQUISITION_TIME",
                retryable=False,
            ) from exc
    else:
        raise ProviderError(
            f"Missing required acquisition timestamp ({context}). "
            "Provide an ISO-8601 UTC timestamp; SpectraEarth never guesses observation dates.",
            error_code="MISSING_ACQUISITION_TIME",
            retryable=False,
        )
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _validate_wgs84_bbox(bbox: tuple[float, float, float, float], *, context: str) -> None:
    min_lon, min_lat, max_lon, max_lat = bbox
    if not all(math.isfinite(v) for v in bbox):
        raise ProviderError(
            f"Non-finite WGS84 bounds computed for {context}.",
            error_code="INVALID_GEOLOCATION",
            retryable=False,
        )
    if (
        min_lon < -180.0
        or max_lon > 180.0
        or min_lat < -90.0
        or max_lat > 90.0
        or min_lon >= max_lon
        or min_lat >= max_lat
    ):
        raise ProviderError(
            f"Invalid WGS84 bounds {bbox} computed for {context}.",
            error_code="INVALID_GEOLOCATION",
            retryable=False,
        )


def _open_nc_dataset(nc_path: Path, group: str | None = None) -> xr.Dataset:
    last_exc: Exception | None = None
    for engine in ("h5netcdf", "netcdf4"):
        try:
            return xr.open_dataset(nc_path, engine=engine, group=group)
        except Exception as exc:
            last_exc = exc
    raise ProviderError(
        f"Failed to read NetCDF dataset '{nc_path.name}'"
        + (f" group '{group}'" if group else "")
        + f": {last_exc}",
        error_code="CORRUPT_NETCDF_FILE",
        retryable=False,
    )


class LocalDatasetProvider:
    """Offline validator and importer for local Sentinel-2 L2A and NASA EMIT L2A datasets."""

    def __init__(
        self,
        settings: Settings,
        *,
        extra_allowed_roots: list[Path] | None = None,
    ) -> None:
        self._settings = settings
        roots = settings.effective_import_roots()
        if extra_allowed_roots:
            for r in extra_allowed_roots:
                resolved = r.resolve()
                if resolved not in roots:
                    roots.append(resolved)
        self._allowed_roots = roots

    @property
    def allowed_roots(self) -> list[Path]:
        return list(self._allowed_roots)

    def import_dataset(
        self,
        input_path: str | Path,
        *,
        sensor: SensorType | None = None,
        aoi: AOIInput | None = None,
    ) -> tuple[SceneRecord, list[str]]:
        """Validate a local file/directory/manifest and return canonical SceneRecord + warnings."""
        raw_str = str(input_path)
        _reject_untrusted_reference(raw_str, field_name="input_path")
        candidate = Path(raw_str)
        if not candidate.is_absolute():
            data_relative = (self._settings.data_dir / candidate).resolve()
            cwd_relative = (Path.cwd() / candidate).resolve()
            candidate = data_relative if data_relative.exists() else cwd_relative
        else:
            candidate = candidate.resolve()

        target = _ensure_within_roots(candidate, self._allowed_roots, error_code="PATH_NOT_ALLOWED")
        if not target.exists():
            raise ProviderError(
                f"Local dataset path does not exist: '{target}'.",
                error_code="LOCAL_PATH_NOT_FOUND",
                retryable=False,
            )

        resolved_sensor, manifest_path, nc_path = self._detect_source(target, sensor=sensor)
        if resolved_sensor == "sentinel2":
            assert manifest_path is not None
            record, warnings = self._import_sentinel2_manifest(manifest_path, aoi=aoi)
        else:
            record, warnings = self._import_emit(
                manifest_path=manifest_path,
                nc_path=nc_path,
                aoi=aoi,
            )

        canonical_manifest = self._write_registry_manifest(record)
        final_record = record.model_copy(update={"manifest_path": str(canonical_manifest)})
        return final_record, warnings

    def save_uploaded_files(
        self,
        files: list[tuple[str, bytes]],
    ) -> Path:
        """Persist uploaded files into a sandboxed directory under data_dir/raw/uploads."""
        if not files:
            raise ProviderError(
                "No files provided in upload request.",
                error_code="EMPTY_UPLOAD",
                retryable=False,
            )
        total_bytes = sum(len(content) for _, content in files)
        if total_bytes > self._settings.max_upload_bytes:
            raise ProviderError(
                f"Upload size ({total_bytes} bytes) exceeds limit of "
                f"{self._settings.max_upload_bytes} bytes.",
                error_code="UPLOAD_TOO_LARGE",
                retryable=False,
            )

        upload_dir = (self._settings.data_dir / "raw" / "uploads" / uuid.uuid4().hex[:12]).resolve()
        upload_dir.mkdir(parents=True, exist_ok=True)
        for raw_name, content in files:
            clean_name = Path(raw_name).name
            if not clean_name or clean_name in {".", ".."} or "\x00" in raw_name:
                raise ProviderError(
                    f"Unsafe upload filename '{raw_name}'.",
                    error_code="UNSAFE_UPLOAD_FILENAME",
                    retryable=False,
                )
            ext = Path(clean_name).suffix.lower()
            if ext not in _ALLOWED_UPLOAD_EXTENSIONS:
                raise ProviderError(
                    f"Unsupported uploaded file extension '{ext}' for '{clean_name}'.",
                    error_code="UNSUPPORTED_FILE_TYPE",
                    retryable=False,
                )
            dest = (upload_dir / clean_name).resolve()
            if not dest.is_relative_to(upload_dir):
                raise ProviderError(
                    f"Path escape detected in upload filename '{raw_name}'.",
                    error_code="PATH_ESCAPE_DENIED",
                    retryable=False,
                )
            dest.write_bytes(content)

        return upload_dir

    def _detect_source(
        self,
        target: Path,
        *,
        sensor: SensorType | None,
    ) -> tuple[SensorType, Path | None, Path | None]:
        if target.is_file():
            suffix = target.suffix.lower()
            if suffix == ".nc":
                if sensor == "sentinel2":
                    raise ProviderError(
                        "NetCDF (.nc) input is incompatible with sensor='sentinel2'.",
                        error_code="SENSOR_MISMATCH",
                        retryable=False,
                    )
                return "emit", None, target
            if suffix == ".json":
                payload = self._read_json_file(target)
                detected = self._sensor_from_json(payload, fallback=sensor)
                return detected, target, None
            raise ProviderError(
                f"Unsupported input file '{target.name}'. "
                "Provide a manifest .json or EMIT .nc file.",
                error_code="UNSUPPORTED_INPUT_FORMAT",
                retryable=False,
            )

        # Directory input
        if sensor != "emit":
            for name in _SENTINEL2_MANIFEST_CANDIDATES:
                candidate = target / name
                if candidate.is_file():
                    payload = self._read_json_file(candidate)
                    detected = self._sensor_from_json(payload, fallback=sensor or "sentinel2")
                    if detected == "sentinel2":
                        return "sentinel2", candidate, None
                    if sensor is None:
                        return "emit", candidate, None

        if sensor != "sentinel2":
            for name in _EMIT_MANIFEST_CANDIDATES:
                candidate = target / name
                if candidate.is_file():
                    payload = self._read_json_file(candidate)
                    detected = self._sensor_from_json(payload, fallback="emit")
                    if detected == "emit":
                        return "emit", candidate, None

            rfl_nc = sorted(
                p for p in target.glob("*.nc")
                if "_rfl_" in p.name.lower() and "uncert" not in p.name.lower()
            )
            any_nc = rfl_nc or sorted(target.glob("*.nc"))
            if any_nc:
                return "emit", None, any_nc[0]

        raise ProviderError(
            f"No valid Sentinel-2 manifest/STAC item or EMIT .nc dataset found in '{target}'. "
            "Provide a documented manifest.json or an EMIT L2A .nc file.",
            error_code="MISSING_MANIFEST",
            retryable=False,
        )

    def _read_json_file(self, path: Path) -> dict[str, Any]:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            raise ProviderError(
                f"Failed to parse JSON manifest '{path.name}': {exc}",
                error_code="CORRUPT_MANIFEST_JSON",
                retryable=False,
            ) from exc
        if not isinstance(data, dict):
            raise ProviderError(
                f"Manifest '{path.name}' must be a JSON object.",
                error_code="INVALID_MANIFEST_SCHEMA",
                retryable=False,
            )
        return data

    def _sensor_from_json(
        self,
        payload: dict[str, Any],
        *,
        fallback: SensorType | None,
    ) -> SensorType:
        raw_sensor = str(payload.get("sensor", "")).lower()
        if raw_sensor in {"sentinel2", "emit", "landsat"}:
            return raw_sensor  # type: ignore[return-value]
        if "reflectance_file" in payload:
            return "emit"
        if payload.get("type") == "Feature" and "assets" in payload:
            return "sentinel2"
        if "bands" in payload and isinstance(payload["bands"], dict):
            return "sentinel2"
        if fallback is not None:
            return fallback
        raise ProviderError(
            "Unable to determine satellite sensor from manifest; specify 'sensor' explicitly.",
            error_code="UNKNOWN_SENSOR",
            retryable=False,
        )

    def _parse_sentinel2_payload(
        self,
        manifest_path: Path,
        payload: dict[str, Any],
    ) -> Sentinel2LocalManifest:
        base_dir = manifest_path.parent

        # Format 1: Phase 01 canonical SceneRecord manifest.json
        if (
            "assets" in payload
            and isinstance(payload["assets"], list)
            and "source_item_id" in payload
        ):
            band_files: dict[str, str] = {}
            for asset in payload["assets"]:
                if not isinstance(asset, dict):
                    continue
                band_id = str(asset.get("band_id", ""))
                local_rel = asset.get("local_path")
                if local_rel:
                    cand = Path(str(local_rel))
                    if cand.is_absolute() and cand.is_relative_to(base_dir.resolve()):
                        band_files[band_id] = str(cand.relative_to(base_dir.resolve()))
                    elif not cand.is_absolute():
                        band_files[band_id] = str(local_rel)
                    elif (base_dir / cand.name).is_file():
                        band_files[band_id] = cand.name
                    else:
                        band_files[band_id] = str(local_rel)
                elif (base_dir / f"{band_id}.tif").is_file():
                    band_files[band_id] = f"{band_id}.tif"

            provenance_url = None
            for asset in payload["assets"]:
                if isinstance(asset, dict) and asset.get("href_sanitized"):
                    provenance_url = sanitize_url(str(asset["href_sanitized"]))
                    break

            raw_manifest = {
                "sensor": "sentinel2",
                "collection_id": payload.get("collection_id") or SENTINEL2_COLLECTION,
                "source_item_id": payload["source_item_id"],
                "product": payload.get("product") or "S2MSI2A",
                "version": payload.get("version") or "05.00",
                "acquired_at": payload.get("acquired_at"),
                "crs": payload.get("crs"),
                "bbox": payload.get("bbox"),
                "footprint_geojson": payload.get("footprint_geojson"),
                "bands": band_files,
                "cloud_cover_pct": payload.get("cloud_cover_pct"),
                "is_derived_crop": bool(payload.get("is_derived_crop", True)),
                "provenance_url": provenance_url,
            }
            try:
                return Sentinel2LocalManifest.model_validate(raw_manifest)
            except ValidationError as exc:
                raise ProviderError(
                    f"Invalid Sentinel-2 manifest '{manifest_path.name}': {exc}",
                    error_code="INVALID_MANIFEST_SCHEMA",
                    retryable=False,
                ) from exc

        # Format 2: Local STAC Item GeoJSON Feature
        if payload.get("type") == "Feature" and isinstance(payload.get("assets"), dict):
            props = payload.get("properties") or {}
            if not isinstance(props, dict):
                raise ProviderError(
                    "Local STAC item 'properties' must be an object.",
                    error_code="INVALID_MANIFEST_SCHEMA",
                    retryable=False,
                )
            band_files = {}
            required_set = set(SENTINEL2_REQUIRED_BANDS)
            for asset_key, asset_obj in payload["assets"].items():
                if not isinstance(asset_obj, dict) or not asset_obj.get("href"):
                    continue
                href = str(asset_obj["href"])
                if asset_key in required_set:
                    band_files[asset_key] = href
                    continue
                eo_bands = asset_obj.get("eo:bands")
                if isinstance(eo_bands, list):
                    for bm in eo_bands:
                        if isinstance(bm, dict):
                            bname = str(bm.get("name", "")).upper()
                            if bname in required_set and bname not in band_files:
                                band_files[bname] = href

            epsg = props.get("proj:epsg")
            crs_val = f"EPSG:{epsg}" if epsg is not None else props.get("proj:code")
            raw_stac = {
                "sensor": "sentinel2",
                "collection_id": payload.get("collection") or SENTINEL2_COLLECTION,
                "source_item_id": payload.get("id") or base_dir.name,
                "product": props.get("s2:product_type") or "S2MSI2A",
                "version": props.get("s2:processing_baseline") or "05.00",
                "acquired_at": props.get("datetime"),
                "crs": crs_val,
                "bbox": payload.get("bbox"),
                "footprint_geojson": payload.get("geometry"),
                "bands": band_files,
                "cloud_cover_pct": props.get("eo:cloud_cover"),
                "is_derived_crop": bool(props.get("spectraearth:is_derived_crop", False)),
            }
            try:
                return Sentinel2LocalManifest.model_validate(raw_stac)
            except ValidationError as exc:
                raise ProviderError(
                    f"Invalid local STAC item '{manifest_path.name}': {exc}",
                    error_code="INVALID_MANIFEST_SCHEMA",
                    retryable=False,
                ) from exc

        # Format 3: Documented Sentinel2LocalManifest
        if "acquired_at" not in payload or not payload.get("acquired_at"):
            raise ProviderError(
                f"Manifest '{manifest_path.name}' missing required 'acquired_at' UTC timestamp.",
                error_code="MISSING_ACQUISITION_TIME",
                retryable=False,
            )
        try:
            return Sentinel2LocalManifest.model_validate(payload)
        except ValidationError as exc:
            raise ProviderError(
                f"Invalid Sentinel-2 manifest '{manifest_path.name}': {exc}",
                error_code="INVALID_MANIFEST_SCHEMA",
                retryable=False,
            ) from exc

    def _import_sentinel2_manifest(
        self,
        manifest_path: Path,
        *,
        aoi: AOIInput | None,
    ) -> tuple[SceneRecord, list[str]]:
        payload = self._read_json_file(manifest_path)
        manifest = self._parse_sentinel2_payload(manifest_path, payload)
        acquired_at = _parse_utc_datetime(manifest.acquired_at, context="Sentinel-2 manifest")
        base_dir = manifest_path.parent

        missing = [b for b in SENTINEL2_REQUIRED_BANDS if b not in manifest.bands]
        if missing:
            raise MissingRequiredBandsError(
                f"Local Sentinel-2 dataset '{manifest.source_item_id}' missing required "
                f"L2A layers: {', '.join(missing)}. All 12 spectral bands plus SCL are required."
            )
        if "B10" in manifest.bands:
            raise ProviderError(
                "Band B10 is not part of Sentinel-2 L2A reflectance products.",
                error_code="INVALID_L2A_BAND_B10",
                retryable=False,
            )

        manifest_crs_obj: CRS | None = None
        if manifest.crs:
            try:
                manifest_crs_obj = CRS.from_user_input(manifest.crs)
            except Exception as exc:
                raise ProviderError(
                    f"Invalid CRS '{manifest.crs}' in manifest: {exc}",
                    error_code="INVALID_CRS",
                    retryable=False,
                ) from exc

        detected_crs_obj: CRS | None = None
        all_wgs84_bounds: list[tuple[float, float, float, float]] = []
        assets: list[AssetReference] = []
        artifact_ids: list[str] = []
        native_resolutions: dict[str, float] = {}
        warnings: list[str] = []

        for band_id in SENTINEL2_REQUIRED_BANDS:
            rel_path = manifest.bands[band_id]
            band_file = _resolve_child_file(
                base_dir,
                rel_path,
                field_name=f"bands.{band_id}",
            )

            try:
                with rasterio.open(band_file) as src:
                    if src.width <= 0 or src.height <= 0 or src.count < 1:
                        raise ProviderError(
                            f"Raster '{band_file.name}' has invalid dimensions "
                            f"({src.width}x{src.height}).",
                            error_code="INVALID_RASTER_DIMENSIONS",
                            retryable=False,
                        )
                    if src.crs is None:
                        raise ProviderError(
                            f"Raster '{band_file.name}' lacks CRS metadata.",
                            error_code="MISSING_CRS",
                            retryable=False,
                        )
                    if (
                        not math.isfinite(src.transform.a)
                        or not math.isfinite(src.transform.e)
                        or abs(src.transform.a) == 0.0
                        or abs(src.transform.e) == 0.0
                    ):
                        raise ProviderError(
                            f"Raster '{band_file.name}' has degenerate affine geolocation.",
                            error_code="INVALID_GEOLOCATION",
                            retryable=False,
                        )

                    if detected_crs_obj is None:
                        detected_crs_obj = src.crs
                    elif src.crs != detected_crs_obj:
                        raise ProviderError(
                            f"Band '{band_id}' CRS ({src.crs}) does not match "
                            f"scene CRS ({detected_crs_obj}).",
                            error_code="CRS_MISMATCH",
                            retryable=False,
                        )

                    if manifest_crs_obj is not None and src.crs != manifest_crs_obj:
                        raise ProviderError(
                            f"Raster '{band_file.name}' CRS ({src.crs}) disagrees with "
                            f"manifest CRS ({manifest_crs_obj}).",
                            error_code="CRS_MISMATCH",
                            retryable=False,
                        )

                    transformer = pyproj.Transformer.from_crs(
                        src.crs,
                        "EPSG:4326",
                        always_xy=True,
                    )
                    xs, ys = transformer.transform(
                        [src.bounds.left, src.bounds.right, src.bounds.left, src.bounds.right],
                        [src.bounds.bottom, src.bounds.bottom, src.bounds.top, src.bounds.top],
                    )
                    band_wgs84 = (float(min(xs)), float(min(ys)), float(max(xs)), float(max(ys)))
                    _validate_wgs84_bbox(band_wgs84, context=band_file.name)
                    all_wgs84_bounds.append(band_wgs84)

                    res_x = abs(float(src.transform.a))
                    nodata_val = src.nodata
                    width_val = int(src.width)
                    height_val = int(src.height)
                    crs_str = str(src.crs)
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(
                    f"Corrupt or unreadable raster '{band_file.name}': {exc}",
                    error_code="CORRUPT_RASTER_FILE",
                    retryable=False,
                ) from exc

            checksum = _sha256_file(band_file)
            size_bytes = band_file.stat().st_size
            native_res = (
                round(res_x, 3)
                if "degree" not in crs_str.lower()
                else SENTINEL2_NATIVE_RESOLUTIONS_M.get(band_id, 20.0)
            )
            native_resolutions[band_id] = native_res
            artifact_id = f"local/sentinel2/{manifest.source_item_id}/{band_file.name}"
            artifact_ids.append(artifact_id)
            assets.append(
                AssetReference(
                    band_id=band_id,
                    asset_key=band_id,
                    href_sanitized=sanitize_url(manifest.provenance_url)
                    if manifest.provenance_url
                    else f"local://{band_file.name}",
                    media_type="image/tiff; application=geotiff",
                    native_resolution_m=native_res,
                    local_path=str(band_file),
                    present=True,
                    sha256=checksum,
                    size_bytes=size_bytes,
                    nodata=nodata_val if nodata_val is not None else manifest.nodata,
                    width=width_val,
                    height=height_val,
                    crs=crs_str,
                )
            )

        actual_bbox = (
            min(b[0] for b in all_wgs84_bounds),
            min(b[1] for b in all_wgs84_bounds),
            max(b[2] for b in all_wgs84_bounds),
            max(b[3] for b in all_wgs84_bounds),
        )
        _validate_wgs84_bbox(actual_bbox, context=manifest.source_item_id)
        actual_footprint = _bbox_to_polygon(actual_bbox)

        # Validate manifest footprint/bbox overlap against actual raster footprint.
        if manifest.bbox is not None:
            _validate_wgs84_bbox(manifest.bbox, context="manifest.bbox")
            if not box(*manifest.bbox).intersects(box(*actual_bbox)):
                raise ProviderError(
                    "Manifest bbox does not overlap actual raster WGS84 bounds.",
                    error_code="GEOLOCATION_MISMATCH",
                    retryable=False,
                )
        if manifest.footprint_geojson is not None:
            try:
                mf_geom = shape(manifest.footprint_geojson)
            except Exception as exc:
                raise ProviderError(
                    f"Invalid manifest footprint_geojson: {exc}",
                    error_code="INVALID_GEOLOCATION",
                    retryable=False,
                ) from exc
            if (
                mf_geom.is_empty
                or not mf_geom.is_valid
                or not mf_geom.intersects(box(*actual_bbox))
            ):
                raise ProviderError(
                    "Manifest footprint_geojson is invalid or disjoint from raster bounds.",
                    error_code="GEOLOCATION_MISMATCH",
                    retryable=False,
                )

        aoi_coverage_pct: float | None = None
        fully_covers_aoi: bool | None = None
        if aoi is not None:
            aoi_coverage_pct, fully_covers_aoi = compute_aoi_coverage(actual_footprint, aoi)
            if fully_covers_aoi is False:
                warnings.append(
                    f"Local scene covers {aoi_coverage_pct:.1f}% of requested AOI "
                    "(partial coverage)."
                )

        if manifest.cloud_cover_pct is not None and manifest.cloud_cover_pct > 20.0:
            warnings.append(
                f"Scene-average cloud cover is {manifest.cloud_cover_pct:.1f}% "
                "(hint only; pixel SCL required)."
            )

        status = "partial_coverage" if fully_covers_aoi is False else "fetched_raw"
        provenance = (
            sanitize_url(manifest.provenance_url)
            if manifest.provenance_url
            else f"local-import:{manifest_path.name}"
        )
        record = SceneRecord(
            scene_id=f"sentinel2:{manifest.source_item_id}",
            sensor="sentinel2",
            product=manifest.product,
            version=manifest.version,
            source_item_id=manifest.source_item_id,
            collection_id=manifest.collection_id,
            acquisition_mode="local",
            acquired_at=acquired_at,
            ingested_at=datetime.now(UTC),
            footprint_geojson=actual_footprint,
            bbox=actual_bbox,
            crs=str(detected_crs_obj),
            cloud_cover_pct=manifest.cloud_cover_pct,
            aoi_coverage_pct=aoi_coverage_pct,
            fully_covers_aoi=fully_covers_aoi,
            native_resolutions=native_resolutions,
            bands=list(SENTINEL2_REQUIRED_BANDS),
            assets=assets,
            local_artifact_ids=artifact_ids,
            manifest_path=None,
            status=status,
            quality_warnings=warnings,
            is_derived_crop=manifest.is_derived_crop,
            provenance_source=provenance,
            scale_offset={
                "reflectance": {"scale": manifest.scale, "offset": manifest.offset}
            },
            pipeline_version=self._settings.pipeline_version,
        )
        return record, warnings

    def _import_emit(
        self,
        *,
        manifest_path: Path | None,
        nc_path: Path | None,
        aoi: AOIInput | None,
    ) -> tuple[SceneRecord, list[str]]:
        manifest: EmitLocalManifest | None = None
        if manifest_path is not None:
            payload = self._read_json_file(manifest_path)
            try:
                manifest = EmitLocalManifest.model_validate(payload)
            except ValidationError as exc:
                raise ProviderError(
                    f"Invalid EMIT manifest '{manifest_path.name}': {exc}",
                    error_code="INVALID_MANIFEST_SCHEMA",
                    retryable=False,
                ) from exc
            base_dir = manifest_path.parent
            rfl_path = _resolve_child_file(
                base_dir,
                manifest.reflectance_file,
                field_name="reflectance_file",
            )
            mask_path = (
                _resolve_child_file(base_dir, manifest.mask_file, field_name="mask_file")
                if manifest.mask_file
                else None
            )
        else:
            assert nc_path is not None
            rfl_path = nc_path
            base_dir = rfl_path.parent
            mask_candidates = sorted(
                p for p in base_dir.glob("*.nc") if "_mask_" in p.name.lower()
            )
            mask_path = mask_candidates[0] if mask_candidates else None

        # Validate EMIT reflectance cube, wavelengths, GLT, acquisition time, and geolocation.
        with _open_nc_dataset(rfl_path, group=None) as root_ds:
            if "reflectance" not in root_ds:
                raise ProviderError(
                    f"EMIT NetCDF '{rfl_path.name}' missing 'reflectance' variable.",
                    error_code="MISSING_EMIT_REFLECTANCE",
                    retryable=False,
                )
            rfl_var = root_ds["reflectance"]
            if rfl_var.ndim != 3 or any(dim <= 0 for dim in rfl_var.shape):
                raise ProviderError(
                    f"EMIT 'reflectance' variable has invalid shape {rfl_var.shape}.",
                    error_code="INVALID_RASTER_DIMENSIONS",
                    retryable=False,
                )
            rfl_height, rfl_width, band_count = (
                int(rfl_var.shape[0]),
                int(rfl_var.shape[1]),
                int(rfl_var.shape[2]),
            )
            nodata_attr = rfl_var.attrs.get("_FillValue")
            raw_time = (
                manifest.acquired_at
                if manifest and manifest.acquired_at is not None
                else root_ds.attrs.get("time_coverage_start")
            )
            acquired_at = _parse_utc_datetime(raw_time, context=f"EMIT {rfl_path.name}")
            granule_id = (
                (manifest.source_item_id if manifest else None)
                or str(root_ds.attrs.get("granule_id") or "")
                or rfl_path.stem
            )
            root_attrs = dict(root_ds.attrs)

        with _open_nc_dataset(rfl_path, group="sensor_band_parameters") as bp_ds:
            if "wavelengths" not in bp_ds:
                raise ProviderError(
                    f"EMIT NetCDF '{rfl_path.name}' missing 'sensor_band_parameters/wavelengths'.",
                    error_code="MISSING_EMIT_WAVELENGTHS",
                    retryable=False,
                )
            wavelengths = np.asarray(bp_ds["wavelengths"].values, dtype=float)
            if wavelengths.size == 0 or not np.isfinite(wavelengths).all():
                raise ProviderError(
                    f"EMIT '{rfl_path.name}' has empty or non-finite wavelengths metadata.",
                    error_code="INVALID_EMIT_WAVELENGTHS",
                    retryable=False,
                )
            if wavelengths.size != band_count:
                raise ProviderError(
                    f"EMIT wavelength count ({wavelengths.size}) does not match "
                    f"reflectance band dimension ({band_count}).",
                    error_code="EMIT_BAND_MISMATCH",
                    retryable=False,
                )

        with _open_nc_dataset(rfl_path, group="location") as loc_ds:
            if "glt_x" not in loc_ds or "glt_y" not in loc_ds:
                raise ProviderError(
                    f"EMIT NetCDF '{rfl_path.name}' missing required GLT arrays (glt_x, glt_y).",
                    error_code="MISSING_EMIT_GLT",
                    retryable=False,
                )
            glt_x = np.asarray(loc_ds["glt_x"].values)
            glt_y = np.asarray(loc_ds["glt_y"].values)
            if glt_x.size == 0 or glt_y.size == 0:
                raise ProviderError(
                    f"EMIT GLT arrays in '{rfl_path.name}' are empty.",
                    error_code="INVALID_EMIT_GLT",
                    retryable=False,
                )

            if "lon" in loc_ds and "lat" in loc_ds:
                lon_vals = np.asarray(loc_ds["lon"].values, dtype=float)
                lat_vals = np.asarray(loc_ds["lat"].values, dtype=float)
                valid_mask = (
                    np.isfinite(lon_vals)
                    & np.isfinite(lat_vals)
                    & (lon_vals >= -180.0)
                    & (lon_vals <= 180.0)
                    & (lat_vals >= -90.0)
                    & (lat_vals <= 90.0)
                )
                if not valid_mask.any():
                    raise ProviderError(
                        f"EMIT location lon/lat in '{rfl_path.name}' "
                        "contain no valid WGS84 coords.",
                        error_code="INVALID_GEOLOCATION",
                        retryable=False,
                    )
                bbox = (
                    float(lon_vals[valid_mask].min()),
                    float(lat_vals[valid_mask].min()),
                    float(lon_vals[valid_mask].max()),
                    float(lat_vals[valid_mask].max()),
                )
            else:
                try:
                    bbox = (
                        float(root_attrs["westernmost_longitude"]),
                        float(root_attrs["southernmost_latitude"]),
                        float(root_attrs["easternmost_longitude"]),
                        float(root_attrs["northernmost_latitude"]),
                    )
                except Exception as exc:
                    raise ProviderError(
                        f"EMIT '{rfl_path.name}' lacks valid location/lon+lat or bbox attrs.",
                        error_code="INVALID_GEOLOCATION",
                        retryable=False,
                    ) from exc

        _validate_wgs84_bbox(bbox, context=rfl_path.name)
        footprint = _bbox_to_polygon(bbox)

        warnings: list[str] = []
        aoi_coverage_pct: float | None = None
        fully_covers_aoi: bool | None = None
        if aoi is not None:
            aoi_coverage_pct, fully_covers_aoi = compute_aoi_coverage(footprint, aoi)
            if fully_covers_aoi is False:
                warnings.append(
                    f"Local EMIT swath covers {aoi_coverage_pct:.1f}% of requested AOI "
                    "(partial coverage)."
                )

        if mask_path is None:
            warnings.append("Companion EMIT L2A MASK NetCDF not provided; only RFL file indexed.")

        rfl_sha = _sha256_file(rfl_path)
        assets = [
            AssetReference(
                band_id="EMIT_L2A_RFL",
                asset_key="reflectance",
                href_sanitized=sanitize_url(manifest.provenance_url)
                if manifest and manifest.provenance_url
                else f"local://{rfl_path.name}",
                media_type="application/x-netcdf",
                native_resolution_m=60.0,
                local_path=str(rfl_path),
                present=True,
                sha256=rfl_sha,
                size_bytes=rfl_path.stat().st_size,
                nodata=float(nodata_attr) if nodata_attr is not None else -9999.0,
                width=rfl_width,
                height=rfl_height,
                crs="EPSG:4326 (GLT swath)",
            )
        ]
        artifact_ids = [f"local/emit/{granule_id}/{rfl_path.name}"]

        if mask_path is not None:
            assets.append(
                AssetReference(
                    band_id="EMIT_L2A_MASK",
                    asset_key="mask",
                    href_sanitized=f"local://{mask_path.name}",
                    media_type="application/x-netcdf",
                    native_resolution_m=60.0,
                    local_path=str(mask_path),
                    present=True,
                    sha256=_sha256_file(mask_path),
                    size_bytes=mask_path.stat().st_size,
                    crs="EPSG:4326 (GLT swath)",
                )
            )
            artifact_ids.append(f"local/emit/{granule_id}/{mask_path.name}")

        collection_id = manifest.collection_id if manifest else "C2408750690-LPCLOUD"
        product = manifest.product if manifest else "EMITL2ARFL"
        version = manifest.version if manifest else "001"
        is_crop = manifest.is_derived_crop if manifest else False
        provenance = (
            sanitize_url(manifest.provenance_url)
            if manifest and manifest.provenance_url
            else f"local-import:{rfl_path.name}"
        )

        record = SceneRecord(
            scene_id=f"emit:{granule_id}",
            sensor="emit",
            product=product,
            version=version,
            source_item_id=granule_id,
            collection_id=collection_id,
            acquisition_mode="local",
            acquired_at=acquired_at,
            ingested_at=datetime.now(UTC),
            footprint_geojson=footprint,
            bbox=bbox,
            crs="EPSG:4326 (GLT swath)",
            cloud_cover_pct=None,
            aoi_coverage_pct=aoi_coverage_pct,
            fully_covers_aoi=fully_covers_aoi,
            native_resolutions={"reflectance": 60.0},
            bands=[
                f"EMIT_L2A_{band_count}_BANDS ({wavelengths.min():.1f}-{wavelengths.max():.1f} nm)"
            ],
            assets=assets,
            local_artifact_ids=artifact_ids,
            manifest_path=None,
            status="partial_coverage" if fully_covers_aoi is False else "fetched_raw",
            quality_warnings=warnings,
            is_derived_crop=is_crop,
            provenance_source=provenance,
            scale_offset={"reflectance": {"scale": 1.0, "offset": 0.0}},
            pipeline_version=self._settings.pipeline_version,
        )
        return record, warnings

    def _write_registry_manifest(self, record: SceneRecord) -> Path:
        manifest_dir = self._settings.data_dir / "registry" / "manifests"
        manifest_dir.mkdir(parents=True, exist_ok=True)
        out_path = (manifest_dir / f"{_safe_scene_filename(record.scene_id)}.json").resolve()
        final_record = record.model_copy(update={"manifest_path": str(out_path)})
        out_path.write_text(
            json.dumps(final_record.model_dump(mode="json"), indent=2),
            encoding="utf-8",
        )
        return out_path
