"""CLI to run causal temporal stress detection and fair baseline comparison on dev scenes."""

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
from app.evaluation.protocol import DataLeakageError, evaluate_dev_series  # noqa: E402
from app.providers.base import ProviderError  # noqa: E402
from app.registry.store import RegistryStore  # noqa: E402
from app.science.temporal import load_temporal_observations_from_cubes  # noqa: E402
from app.storage.cube_store import CubeStore  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run causal multi-date temporal analysis and RGB/naive baseline dev evaluation."
    )
    parser.add_argument("--sensor", choices=["sentinel2", "emit"], default="sentinel2")
    parser.add_argument(
        "--scene-ids",
        nargs="+",
        default=None,
        help="Explicit co-registered normalized scene_ids (auto-discovers normalized dev scenes if omitted)",
    )
    parser.add_argument("--stride", type=int, default=4, help="Pixel subsampling stride for summary")
    parser.add_argument("--seed", type=int, default=42, help="Fixed evaluation seed")
    args = parser.parse_args()

    settings = get_settings()
    registry = RegistryStore(settings.data_dir / "registry" / "spectraearth.sqlite")
    cube_store = CubeStore(settings.data_dir)

    try:
        if args.scene_ids:
            scene_ids = args.scene_ids
        else:
            scenes, _ = registry.list_scenes(sensor=args.sensor, limit=50)
            scene_ids = [
                s.scene_id
                for s in scenes
                if cube_store.load_metadata(s.sensor, s.scene_id, settings.pipeline_version)
                is not None
            ]

        observations = load_temporal_observations_from_cubes(
            cube_store=cube_store,
            sensor=args.sensor,
            scene_ids=scene_ids,
            pipeline_version=settings.pipeline_version,
        )
        summary = evaluate_dev_series(
            observations,
            seed=args.seed,
            sample_stride=max(1, args.stride),
        )
        print(json.dumps(summary, indent=2))
        return 0
    except (DataLeakageError, ProviderError) as exc:
        print(
            json.dumps({"status": "error", "message": str(exc)}, indent=2),
            file=sys.stderr,
        )
        return 1
    finally:
        cube_store.close_all()
        registry.close()


if __name__ == "__main__":
    raise SystemExit(main())
