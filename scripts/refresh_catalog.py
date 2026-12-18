"""CLI to run bounded catalog refresh checks once or on an interval."""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import date
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[1]
_API_ROOT = _REPO_ROOT / "services" / "api"
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.config import get_settings  # noqa: E402
from app.jobs.manager import JobManager  # noqa: E402
from app.providers.emit import EmitProvider  # noqa: E402
from app.providers.sentinel2 import Sentinel2Provider  # noqa: E402
from app.registry.store import RegistryStore  # noqa: E402
from app.schemas.jobs import RefreshRequest  # noqa: E402
from app.schemas.scenes import AOIInput  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check Sentinel-2 L2A and/or NASA EMIT catalogs for newly published scenes."
    )
    parser.add_argument("--sensor", choices=["sentinel2", "emit", "all"], default="all")
    parser.add_argument(
        "--bbox",
        nargs=4,
        type=float,
        required=True,
        metavar=("MIN_LON", "MIN_LAT", "MAX_LON", "MAX_LAT"),
    )
    parser.add_argument("--start", required=True, help="Start date YYYY-MM-DD")
    parser.add_argument("--end", required=True, help="End date YYYY-MM-DD")
    parser.add_argument("--max-cloud", type=float, default=None)
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument("--once", action="store_true", help="Run a single refresh pass and exit")
    parser.add_argument(
        "--interval-seconds",
        type=int,
        default=None,
        help="Polling interval in seconds when not using --once",
    )
    args = parser.parse_args()

    settings = get_settings()
    interval = args.interval_seconds or settings.refresh_interval_seconds
    registry = RegistryStore(settings.data_dir / "registry" / "spectraearth.sqlite")
    providers = {
        "sentinel2": Sentinel2Provider(settings),
        "emit": EmitProvider(settings),
    }
    manager = JobManager(registry=registry, providers=providers, settings=settings)

    req = RefreshRequest(
        sensor=args.sensor,
        aoi=AOIInput(bbox=(args.bbox[0], args.bbox[1], args.bbox[2], args.bbox[3])),
        start_date=date.fromisoformat(args.start),
        end_date=date.fromisoformat(args.end),
        max_cloud_cover=args.max_cloud,
        limit=args.limit,
        run_async=False,
    )

    try:
        while True:
            job = manager.run_refresh(req)
            print(json.dumps(job.model_dump(mode="json"), indent=2))
            if args.once:
                return 1 if job.state == "error" else 0
            time.sleep(max(10, interval))
    finally:
        manager.shutdown()
        registry.close()


if __name__ == "__main__":
    raise SystemExit(main())
