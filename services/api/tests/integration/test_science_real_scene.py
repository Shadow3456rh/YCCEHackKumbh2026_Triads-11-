"""Diagnostic smoke test on a genuine normalized Sentinel-2 scene."""

from __future__ import annotations

import shutil
from pathlib import Path

import numpy as np
import pytest
from affine import Affine

from app.config import Settings
from app.geo.grid import rowcol_to_lonlat
from app.geo.normalizer import SceneNormalizer
from app.providers.local import LocalDatasetProvider
from app.registry.store import RegistryStore
from app.science.engine import SpectralScienceEngine
from app.science.sam import build_reference_vector
from app.storage.cube_store import CubeStore

_REPO_ROOT = Path(__file__).resolve().parents[4]
_REAL_S2_DIR = (
    _REPO_ROOT
    / "datasets"
    / "raw"
    / "sentinel2"
    / "S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642"
    / "3ad21c658e58"
)


@pytest.mark.integration
def test_science_engine_on_real_sentinel2_scene_and_independent_numpy_check(
    tmp_path: Path,
) -> None:
    if not (_REAL_S2_DIR / "manifest.json").is_file():
        pytest.skip("Phase 01 real Sentinel-2 local crop not present.")

    scene_copy = tmp_path / "raw" / "s2_real"
    shutil.copytree(_REAL_S2_DIR, scene_copy)

    settings = Settings(_env_file=None, data_dir=tmp_path)
    registry = RegistryStore(tmp_path / "registry" / "spectraearth.sqlite")
    cube_store = CubeStore(tmp_path)
    try:
        rec, _ = LocalDatasetProvider(settings).import_dataset(scene_copy, sensor="sentinel2")
        registry.upsert_scene(rec)
        meta = SceneNormalizer(settings, registry, cube_store).normalize_scene(rec.scene_id)
        handle = cube_store.open_handle(meta)

        engine = SpectralScienceEngine()
        win_res = engine.analyze_window(handle, 0, 0, meta.height, meta.width)

        # Independently verify NDVI, NDRE, NDMI, SAM with raw NumPy on 5 pixels
        rfl_win, q_win = handle.read_window(0, 0, meta.height, meta.width)
        b_idx = {b: i for i, b in enumerate(meta.bands)}
        ref_vec, active_sam, _ = build_reference_vector(
            sensor="sentinel2",
            band_names=meta.bands,
            wavelengths_nm=meta.wavelengths_nm,
            valid_band_mask=win_res.valid_band_mask,
        )

        h, w = meta.height, meta.width
        coords = [
            (10, 10),
            (h // 3, w // 3),
            (h // 2, w // 2),
            (2 * h // 3, 2 * w // 3),
            (h - 10, w - 10),
        ]
        for r, c in coords:
            px_vec = rfl_win[r, c, :]
            b04 = float(px_vec[b_idx["B04"]])
            b05 = float(px_vec[b_idx["B05"]])
            b08 = float(px_vec[b_idx["B08"]])
            b8a = float(px_vec[b_idx["B8A"]])
            b11 = float(px_vec[b_idx["B11"]])
            exp_ndvi = (b08 - b04) / (b08 + b04)
            exp_ndre = (b8a - b05) / (b8a + b05)
            exp_ndmi = (b8a - b11) / (b8a + b11)

            p_sub = px_vec[active_sam].astype(np.float64)
            r_sub = ref_vec[active_sam].astype(np.float64)
            exp_sam = float(
                np.arccos(
                    np.clip(
                        np.dot(p_sub, r_sub) / (np.linalg.norm(p_sub) * np.linalg.norm(r_sub)),
                        -1.0,
                        1.0,
                    )
                )
            )
            assert win_res.indices.ndvi[r, c] == pytest.approx(exp_ndvi, abs=1e-5)
            assert win_res.indices.ndre[r, c] == pytest.approx(exp_ndre, abs=1e-5)
            assert win_res.indices.ndmi[r, c] == pytest.approx(exp_ndmi, abs=1e-5)
            assert win_res.sam_angle[r, c] == pytest.approx(exp_sam, abs=1e-5)

        # Verify rejected pixel (if any bare soil/roof pixel exists) still returns raw spectrum
        excluded_coords = np.argwhere(win_res.masks.bitmask > 0)
        assert len(excluded_coords) > 0
        er, ec = int(excluded_coords[0, 0]), int(excluded_coords[0, 1])
        lon, lat = rowcol_to_lonlat(er, ec, crs=meta.crs, transform=Affine(*meta.transform))
        rejected_px = engine.analyze_pixel(handle, lon, lat)
        assert rejected_px.analysis_status == "excluded"
        assert len(rejected_px.rejection_reasons) >= 1
        assert len(rejected_px.raw_spectrum.samples) == 12
        assert all(s.reflectance is not None for s in rejected_px.raw_spectrum.samples)

        # Diagnostic comparison: naive baseline false-alarms on rejected confounders vs filtered
        excluded_confounders = ~win_res.masks.eligible_mask
        naive_count = int(win_res.naive_baseline_flagged.sum())
        naive_on_excluded = int((win_res.naive_baseline_flagged & excluded_confounders).sum())
        filtered_on_excluded = int(
            (excluded_confounders & (win_res.severity.category_code >= 2)).sum()
        )
        print(
            f"\n[Diagnostic] Real scene {meta.scene_id} ({h}x{w}={h*w} px): "
            f"valid_obs={int(win_res.masks.valid_observation_mask.sum())}, "
            f"eligible={int(win_res.masks.eligible_mask.sum())}, "
            f"naive_red_flagged={naive_count}, "
            f"naive_on_excluded={naive_on_excluded}, "
            f"filtered_on_excluded={filtered_on_excluded}, "
            f"severity={win_res.severity.category_counts}, "
            f"reasons={win_res.masks.reason_counts}"
        )
        assert naive_on_excluded > 0
        assert filtered_on_excluded == 0
    finally:
        cube_store.close_all()
        registry.close()
