"""CLI to import local orbital datasets and list unified registry scenes offline."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[1]
_API_ROOT = _REPO_ROOT / "services" / "api"
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.config import get_settings  # noqa: E402
from app.providers.base import ProviderError  # noqa: E402
from app.providers.local import LocalDatasetProvider  # noqa: E402
from app.registry.store import RegistryStore  # noqa: E402
from app.schemas.scenes import AOIInput  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Import local Sentinel-2 L2A / NASA EMIT L2A datasets or list registry scenes."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    imp = sub.add_parser("import", help="Validate and import a local dataset directory or file")
    imp.add_argument("--path", required=True, type=Path, help="Local dataset directory or manifest/.nc")
    imp.add_argument("--sensor", choices=["sentinel2", "emit"], default=None)
    imp.add_argument(
        "--bbox",
        nargs=4,
        type=float,
        default=None,
        metavar=("MIN_LON", "MIN_LAT", "MAX_LON", "MAX_LAT"),
        help="Optional AOI bbox for coverage calculation",
    )
    imp.add_argument(
        "--allow-root",
        action="append",
        type=Path,
        default=[],
        help="Additional allowlisted root directory for external judge datasets",
    )

    lst = sub.add_parser("list", help="List scenes stored in the local SQLite registry")
    lst.add_argument("--sensor", choices=["sentinel2", "emit"], default=None)
    lst.add_argument("--mode", choices=["live", "local"], default=None)
    lst.add_argument("--limit", type=int, default=50)

    args = parser.parse_args()
    settings = get_settings()
    registry = RegistryStore(settings.data_dir / "registry" / "spectraearth.sqlite")

    try:
        if args.command == "list":
            items, total = registry.list_scenes(
                sensor=args.sensor,
                acquisition_mode=args.mode,
                limit=args.limit,
            )
            print(
                json.dumps(
                    {
                        "total": total,
                        "returned": len(items),
                        "scenes": [
                            {
                                "scene_id": s.scene_id,
                                "sensor": s.sensor,
                                "acquisition_mode": s.acquisition_mode,
                                "acquired_at": s.acquired_at.isoformat(),
                                "status": s.status,
                                "crs": s.crs,
                                "is_derived_crop": s.is_derived_crop,
                                "artifact_count": len(s.local_artifact_ids),
                                "manifest_path": s.manifest_path,
                            }
                            for s in items
                        ],
                    },
                    indent=2,
                )
            )
            return 0

        aoi = (
            AOIInput(bbox=(args.bbox[0], args.bbox[1], args.bbox[2], args.bbox[3]))
            if args.bbox is not None
            else None
        )
        provider = LocalDatasetProvider(
            settings,
            extra_allowed_roots=[p.resolve() for p in args.allow_root],
        )
        record, warnings = provider.import_dataset(
            args.path.resolve(),
            sensor=args.sensor,
            aoi=aoi,
        )
        stored, created = registry.upsert_scene(record)
        print(
            json.dumps(
                {
                    "created": created,
                    "scene_id": stored.scene_id,
                    "sensor": stored.sensor,
                    "acquisition_mode": stored.acquisition_mode,
                    "acquired_at": stored.acquired_at.isoformat(),
                    "ingested_at": stored.ingested_at.isoformat(),
                    "crs": stored.crs,
                    "bbox": stored.bbox,
                    "aoi_coverage_pct": stored.aoi_coverage_pct,
                    "fully_covers_aoi": stored.fully_covers_aoi,
                    "is_derived_crop": stored.is_derived_crop,
                    "status": stored.status,
                    "artifact_count": len(stored.local_artifact_ids),
                    "manifest_path": stored.manifest_path,
                    "validation_warnings": warnings,
                },
                indent=2,
            )
        )
        return 0
    except ProviderError as exc:
        print(
            json.dumps(
                {
                    "status": "error",
                    "error_code": exc.error_code,
                    "message": exc.message,
                },
                indent=2,
            ),
            file=sys.stderr,
        )
        return 1
    finally:
        registry.close()


if __name__ == "__main__":
    raise SystemExit(main())
