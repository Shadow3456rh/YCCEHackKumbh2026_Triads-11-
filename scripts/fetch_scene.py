"""CLI to search and fetch bounded Sentinel-2 L2A or NASA EMIT L2A scenes."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[1]
_API_ROOT = _REPO_ROOT / "services" / "api"
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.config import get_settings  # noqa: E402
from app.providers.base import ProviderError  # noqa: E402
from app.providers.emit import EmitProvider  # noqa: E402
from app.providers.sentinel2 import Sentinel2Provider  # noqa: E402
from app.registry.store import RegistryStore  # noqa: E402
from app.schemas.scenes import AOIInput, SceneSearchRequest  # noqa: E402


def _load_aoi(bbox: list[float] | None, geojson_path: Path | None) -> AOIInput:
    if bbox is not None:
        return AOIInput(bbox=(bbox[0], bbox[1], bbox[2], bbox[3]))
    assert geojson_path is not None
    payload = json.loads(geojson_path.read_text(encoding="utf-8"))
    if payload.get("type") == "Feature":
        geometry = payload["geometry"]
    elif payload.get("type") == "FeatureCollection":
        geometry = payload["features"][0]["geometry"]
    else:
        geometry = payload
    return AOIInput(geometry=geometry)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Search and retrieve real Sentinel-2 L2A or NASA EMIT L2A scenes over an AOI."
    )
    parser.add_argument("--sensor", choices=["sentinel2", "emit"], required=True)
    aoi_group = parser.add_mutually_exclusive_group(required=True)
    aoi_group.add_argument(
        "--bbox",
        nargs=4,
        type=float,
        metavar=("MIN_LON", "MIN_LAT", "MAX_LON", "MAX_LAT"),
        help="WGS84 bounding box (longitude first)",
    )
    aoi_group.add_argument("--geojson", type=Path, help="Path to GeoJSON Polygon/Feature file")
    parser.add_argument("--start", required=True, help="Start date YYYY-MM-DD")
    parser.add_argument("--end", required=True, help="End date YYYY-MM-DD")
    parser.add_argument("--max-cloud", type=float, default=None, help="Max scene cloud % (0-100)")
    parser.add_argument("--scene-id", default=None, help="Optional specific source item ID")
    parser.add_argument("--limit", type=int, default=5, help="Max search items")
    parser.add_argument("--search-only", action="store_true", help="Only list matching scenes")
    args = parser.parse_args()

    settings = get_settings()
    aoi = _load_aoi(args.bbox, args.geojson)
    provider = Sentinel2Provider(settings) if args.sensor == "sentinel2" else EmitProvider(settings)
    registry = RegistryStore(settings.data_dir / "registry" / "spectraearth.sqlite")

    try:
        if args.search_only:
            req = SceneSearchRequest(
                sensor=args.sensor,
                aoi=aoi,
                start_date=date.fromisoformat(args.start),
                end_date=date.fromisoformat(args.end),
                max_cloud_cover=args.max_cloud,
                limit=args.limit,
            )
            records, next_tok = provider.search(req)
            for rec in records:
                registry.upsert_scene(rec)
            print(
                json.dumps(
                    {
                        "sensor": args.sensor,
                        "count": len(records),
                        "next_page_token": next_tok,
                        "scenes": [
                            {
                                "scene_id": r.scene_id,
                                "source_item_id": r.source_item_id,
                                "acquired_at": r.acquired_at.isoformat(),
                                "cloud_cover_pct": r.cloud_cover_pct,
                                "aoi_coverage_pct": r.aoi_coverage_pct,
                                "fully_covers_aoi": r.fully_covers_aoi,
                            }
                            for r in records
                        ],
                    },
                    indent=2,
                )
            )
            return 0

        target_item_id = args.scene_id
        if target_item_id is None:
            req = SceneSearchRequest(
                sensor=args.sensor,
                aoi=aoi,
                start_date=date.fromisoformat(args.start),
                end_date=date.fromisoformat(args.end),
                max_cloud_cover=args.max_cloud,
                limit=args.limit,
            )
            records, _ = provider.search(req)
            if not records:
                print(
                    json.dumps(
                        {
                            "status": "empty",
                            "sensor": args.sensor,
                            "message": "No matching scenes found for AOI and date window.",
                        },
                        indent=2,
                    )
                )
                return 2
            target_item_id = records[0].source_item_id

        fetched = provider.fetch_aoi(target_item_id, aoi, settings.data_dir / "raw")
        registry.upsert_scene(fetched)
        print(
            json.dumps(
                {
                    "status": fetched.status,
                    "scene_id": fetched.scene_id,
                    "source_item_id": fetched.source_item_id,
                    "collection_id": fetched.collection_id,
                    "acquired_at": fetched.acquired_at.isoformat(),
                    "crs": fetched.crs,
                    "aoi_coverage_pct": fetched.aoi_coverage_pct,
                    "fully_covers_aoi": fetched.fully_covers_aoi,
                    "manifest_path": fetched.manifest_path,
                    "local_artifact_count": len(fetched.local_artifact_ids),
                    "quality_warnings": fetched.quality_warnings,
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
