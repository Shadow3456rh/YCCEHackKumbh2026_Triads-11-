"""Real-data multi-date dev temporal evaluation smoke test (dev split only)."""

from __future__ import annotations

import pytest

from app.config import get_settings
from app.evaluation.protocol import evaluate_dev_series
from app.registry.store import RegistryStore
from app.science.temporal import load_temporal_observations_from_cubes
from app.storage.cube_store import CubeStore


@pytest.mark.integration
def test_temporal_eval_on_real_colocated_sentinel2_dev_scenes() -> None:
    settings = get_settings()
    registry = RegistryStore(settings.data_dir / "registry" / "spectraearth.sqlite")
    cube_store = CubeStore(settings.data_dir)
    try:
        scenes, _ = registry.list_scenes(sensor="sentinel2", limit=50)
        normalized_ids = [
            s.scene_id
            for s in scenes
            if cube_store.load_metadata("sentinel2", s.scene_id, settings.pipeline_version)
            is not None
        ]
        if len(normalized_ids) < 3:
            pytest.skip("Need >= 3 co-located normalized Sentinel-2 dev scenes for evaluation.")

        obs = load_temporal_observations_from_cubes(
            cube_store=cube_store,
            sensor="sentinel2",
            scene_ids=normalized_ids,
            pipeline_version=settings.pipeline_version,
        )
        # Filter to scenes matching the first scene's grid shape in case multiple AOIs exist
        ref = obs[0]
        colocated = [
            o for o in obs
            if o.crs == ref.crs and o.width == ref.width and o.height == ref.height
        ]
        if len(colocated) < 3:
            pytest.skip("Fewer than 3 co-registered scenes on the same dev grid.")

        summary_1 = evaluate_dev_series(colocated, seed=42, sample_stride=4)
        summary_2 = evaluate_dev_series(colocated, seed=42, sample_stride=4)
        assert summary_1 == summary_2
        assert summary_1["observation_count"] >= 3
        assert summary_1["protocol_version"] == "1.0.0-frozen"
        assert summary_1["steps"][0]["insufficient_history_pixels"] == ref.width * ref.height
        assert summary_1["steps"][-1]["insufficient_history_pixels"] < ref.width * ref.height
        print(
            f"\n[Dev Multi-Date] scenes={summary_1['observation_count']}, "
            f"cadence={summary_1['cadence_days']}, "
            f"outcomes={summary_1['outcome_counts']}"
        )
    finally:
        cube_store.close_all()
        registry.close()
