"""CLI to normalize registered Sentinel-2 L2A or NASA EMIT L2A scenes and report memory/timing."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import psutil

_REPO_ROOT = Path(__file__).resolve().parents[1]
_API_ROOT = _REPO_ROOT / "services" / "api"
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.config import get_settings  # noqa: E402
from app.geo.normalizer import SceneNormalizer  # noqa: E402
from app.providers.base import ProviderError  # noqa: E402
from app.registry.store import RegistryStore  # noqa: E402
from app.schemas.scenes import AOIInput  # noqa: E402
from app.storage.cube_store import CubeStore  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Normalize a registered scene into a calibrated spatial cube."
    )
    parser.add_argument("--scene-id", required=True, help="Canonical scene_id in registry")
    parser.add_argument(
        "--bbox",
        nargs=4,
        type=float,
        default=None,
        metavar=("MIN_LON", "MIN_LAT", "MAX_LON", "MAX_LAT"),
        help="Optional WGS84 AOI crop bounds",
    )
    parser.add_argument("--force", action="store_true", help="Recompute even if cube_meta exists")
    args = parser.parse_args()

    settings = get_settings()
    registry = RegistryStore(settings.data_dir / "registry" / "spectraearth.sqlite")
    cube_store = CubeStore(settings.data_dir)
    normalizer = SceneNormalizer(settings=settings, registry=registry, cube_store=cube_store)
    aoi = (
        AOIInput(bbox=(args.bbox[0], args.bbox[1], args.bbox[2], args.bbox[3]))
        if args.bbox is not None
        else None
    )

    proc = psutil.Process()
    t0 = time.perf_counter()
    try:
        meta = normalizer.normalize_scene(args.scene_id, aoi=aoi, force=args.force)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        rss_mb = proc.memory_info().rss / (1024 * 1024)
        print(
            json.dumps(
                {
                    "scene_id": meta.scene_id,
                    "sensor": meta.sensor,
                    "acquired_at": meta.acquired_at.isoformat(),
                    "crs": meta.crs,
                    "shape": [meta.height, meta.width, meta.band_count],
                    "analysis_resolution_m": meta.analysis_resolution_m,
                    "quality_layer": meta.quality_layer,
                    "partial_coverage": meta.partial_coverage,
                    "elapsed_ms": round(elapsed_ms, 2),
                    "rss_mb": round(rss_mb, 2),
                    "cube_meta_path": meta.cube_meta_path,
                },
                indent=2,
            )
        )
        return 0
    except ProviderError as exc:
        print(
            json.dumps(
                {"status": "error", "error_code": exc.error_code, "message": exc.message},
                indent=2,
            ),
            file=sys.stderr,
        )
        return 1
    finally:
        cube_store.close_all()
        registry.close()


if __name__ == "__main__":
    raise SystemExit(main())
