"""Provider abstraction, AOI geometry helpers, retry policy, and URL sanitization."""

from __future__ import annotations

import hashlib
import json
import time
from abc import ABC, abstractmethod
from collections.abc import Callable
from pathlib import Path
from typing import Any, TypeVar
from urllib.parse import urlsplit, urlunsplit

from shapely.geometry import shape

from app.schemas.scenes import AOIInput, SceneRecord, SceneSearchRequest

T = TypeVar("T")
ProgressCallback = Callable[[int, int, str], None]

# Shared GDAL HTTP range-read tuning for fast, bounded COG window downloads.
FAST_GDAL_COG_ENV: dict[str, str] = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
    "GDAL_HTTP_MULTIRANGE": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    "GDAL_HTTP_MULTIPLEX": "YES",
    "GDAL_HTTP_TCP_KEEPALIVE": "YES",
    "GDAL_HTTP_TIMEOUT": "20",
    "GDAL_HTTP_CONNECTTIMEOUT": "10",
    "GDAL_HTTP_MAX_RETRY": "2",
    "GDAL_HTTP_RETRY_DELAY": "0.5",
    "CPL_VSIL_CURL_CHUNK_SIZE": "131072",
    "VSI_CACHE": "TRUE",
    "VSI_CACHE_SIZE": "67108864",
}


class ProviderError(Exception):
    """Structured error raised by acquisition providers."""

    def __init__(
        self,
        message: str,
        *,
        error_code: str,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.error_code = error_code
        self.retryable = retryable


class MissingCredentialsError(ProviderError):
    """Raised when required provider credentials are absent."""

    def __init__(self, message: str, error_code: str = "CREDENTIALS_MISSING") -> None:
        super().__init__(message, error_code=error_code, retryable=False)


class MissingRequiredBandsError(ProviderError):
    """Raised when a catalog item lacks required spectral or quality layers."""

    def __init__(self, message: str, error_code: str = "MISSING_REQUIRED_BANDS") -> None:
        super().__init__(message, error_code=error_code, retryable=False)


class ExpiredTokenError(ProviderError):
    """Raised when a signed URL or ephemeral token expires mid-transfer."""

    def __init__(self, message: str, error_code: str = "TOKEN_EXPIRED") -> None:
        super().__init__(message, error_code=error_code, retryable=True)


class ProviderUnavailableError(ProviderError):
    """Raised when an upstream catalog/download service fails or times out."""

    def __init__(
        self,
        message: str,
        error_code: str = "PROVIDER_UNAVAILABLE",
        *,
        retryable: bool = True,
    ) -> None:
        super().__init__(message, error_code=error_code, retryable=retryable)


def sanitize_url(url: str) -> str:
    """Strip query tokens, fragments, and userinfo before logging or persisting."""
    if not url:
        return ""
    parts = urlsplit(url)
    hostname = parts.hostname or ""
    if parts.port:
        netloc = f"{hostname}:{parts.port}"
    else:
        netloc = hostname
    if not parts.scheme and not netloc:
        return parts.path
    return urlunsplit((parts.scheme, netloc, parts.path, "", ""))


def aoi_hash(aoi: AOIInput) -> str:
    """Compute a deterministic short digest for an AOI polygon or bbox."""
    payload = json.dumps(aoi.to_geojson(), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]


def compute_aoi_coverage(
    footprint_geojson: dict[str, Any],
    aoi: AOIInput,
) -> tuple[float, bool]:
    """Compute percentage [0, 100] of AOI covered by scene footprint and full-coverage boolean."""
    try:
        scene_geom = shape(footprint_geojson)
        aoi_geom = shape(aoi.to_geojson())
    except Exception:
        return (0.0, False)

    if scene_geom.is_empty or aoi_geom.is_empty or aoi_geom.area <= 0.0:
        return (0.0, False)

    intersection_area = scene_geom.intersection(aoi_geom).area
    pct = max(0.0, min(100.0, (intersection_area / aoi_geom.area) * 100.0))
    pct_rounded = round(pct, 2)
    return (pct_rounded, pct_rounded >= 99.9)


def retry_with_backoff(
    fn: Callable[[], T],
    *,
    max_attempts: int = 3,
    base_delay_s: float = 0.5,
    on_expired_token: Callable[[], None] | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> T:
    """Execute fn with bounded exponential backoff and optional token renewal."""
    last_exc: Exception | None = None
    refreshed_token = False

    for attempt in range(1, max_attempts + 1):
        try:
            return fn()
        except ExpiredTokenError as exc:
            last_exc = exc
            if on_expired_token is not None and not refreshed_token and attempt < max_attempts:
                refreshed_token = True
                on_expired_token()
                continue
            if attempt >= max_attempts:
                raise
        except ProviderError as exc:
            last_exc = exc
            if not exc.retryable or attempt >= max_attempts:
                raise
        except (TimeoutError, ConnectionError, OSError) as exc:
            last_exc = exc
            if attempt >= max_attempts:
                raise ProviderUnavailableError(
                    f"Transient provider transport failure after {attempt} attempts: {exc}",
                    retryable=True,
                ) from exc

        delay = base_delay_s * (2 ** (attempt - 1))
        sleep_fn(delay)

    assert last_exc is not None
    raise last_exc


class AcquisitionProvider(ABC):
    """Unified interface for satellite catalog search, metadata lookup, and AOI fetch."""

    sensor_name: str
    collection_id: str

    @abstractmethod
    def search(self, request: SceneSearchRequest) -> tuple[list[SceneRecord], str | None]:
        """Search catalog for scenes intersecting AOI and date window."""

    @abstractmethod
    def get_scene(self, source_item_id: str, aoi: AOIInput | None = None) -> SceneRecord:
        """Fetch canonical metadata for a specific catalog source item."""

    @abstractmethod
    def fetch_aoi(
        self,
        source_item_id: str,
        aoi: AOIInput,
        output_dir: Path,
        bands: list[str] | None = None,
        progress_cb: ProgressCallback | None = None,
    ) -> SceneRecord:
        """Fetch bounded AOI assets locally and write canonical manifest.json."""
