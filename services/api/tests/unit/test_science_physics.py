"""Deterministic unit tests for spectral indices, SAM, confounder rejection, and severity."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest
from rasterio.transform import from_origin

from app.geo.calibration import get_sentinel2_band_centers_nm, get_sentinel2_spectral_bands
from app.geo.grid import rowcol_to_lonlat
from app.schemas.cubes import NormalizedCubeMetadata
from app.science.engine import SpectralScienceEngine
from app.science.indices import compute_emit_indices, compute_sentinel2_indices
from app.science.masks import compute_valid_wavelength_mask, decode_reason_bitmask
from app.science.sam import compute_sam_angle
from app.storage.cube_store import CubeStore


@pytest.mark.unit
def test_hand_calculated_sentinel2_indices_and_zero_invalid_handling() -> None:
    bands = ["B02", "B04", "B05", "B08", "B8A", "B11"]
    # Pixel (0,0): B02=0.04, B04=0.05, B05=0.10, B08=0.45, B8A=0.50, B11=0.20
    # Pixel (0,1): B04=0.0, B08=0.0 (zero denom)
    # Pixel (0,2): all NaN
    cube = np.array(
        [
            [
                [0.04, 0.05, 0.10, 0.45, 0.50, 0.20],
                [0.04, 0.00, 0.00, 0.00, 0.10, 0.10],
                [np.nan, np.nan, np.nan, np.nan, np.nan, np.nan],
            ]
        ],
        dtype=np.float32,
    )
    res = compute_sentinel2_indices(cube, bands)

    assert res.ndvi[0, 0] == pytest.approx((0.45 - 0.05) / (0.45 + 0.05), abs=1e-6)
    assert res.ndre[0, 0] == pytest.approx((0.50 - 0.10) / (0.50 + 0.10), abs=1e-6)
    assert res.ndmi[0, 0] == pytest.approx((0.50 - 0.20) / (0.50 + 0.20), abs=1e-6)
    assert res.ci_red_edge[0, 0] == pytest.approx((0.50 / 0.10) - 1.0, abs=1e-6)
    expected_bsi = ((0.20 + 0.05) - (0.45 + 0.04)) / ((0.20 + 0.05) + (0.45 + 0.04))
    assert res.bsi[0, 0] == pytest.approx(expected_bsi, abs=1e-6)

    assert np.isnan(res.ndvi[0, 1])
    assert np.isnan(res.ci_red_edge[0, 1])
    assert np.isnan(res.ndvi[0, 2])
    assert np.isnan(res.ndmi[0, 2])


@pytest.mark.unit
def test_emit_bandpass_indices_slope_and_water_vapor_band_exclusion() -> None:
    wavelengths = [480.0, 560.0, 665.0, 705.0, 745.0, 855.0, 1390.0, 1610.0, 1880.0]
    good_flags = [True, True, True, True, True, True, True, True, False]

    valid_bands = compute_valid_wavelength_mask(wavelengths, good_flags, "emit")
    # 1390 nm (H2O band) and 1880 nm (bad + H2O band) must be excluded at band level
    assert valid_bands.tolist() == [True, True, True, True, True, True, False, True, False]

    cube = np.array(
        [[[0.04, 0.07, 0.05, 0.11, 0.27, 0.41, 9.99, 0.19, 9.99]]],
        dtype=np.float32,
    )
    res = compute_emit_indices(cube, wavelengths, valid_bands)
    assert res.ndvi[0, 0] == pytest.approx((0.41 - 0.05) / (0.41 + 0.05), abs=1e-6)
    assert res.ndre[0, 0] == pytest.approx((0.41 - 0.11) / (0.41 + 0.11), abs=1e-6)
    assert res.ndmi[0, 0] == pytest.approx((0.41 - 0.19) / (0.41 + 0.19), abs=1e-6)
    assert res.red_edge_slope is not None
    assert res.red_edge_slope[0, 0] == pytest.approx((0.27 - 0.11) / (745.0 - 705.0), abs=1e-6)

    # Removing NIR band leaves NDVI/NDRE/NDMI as NaN cleanly
    no_nir = valid_bands.copy()
    no_nir[5] = False
    res_no_nir = compute_emit_indices(cube, wavelengths, no_nir)
    assert np.isnan(res_no_nir.ndvi[0, 0])
    assert np.isnan(res_no_nir.ndmi[0, 0])


@pytest.mark.unit
def test_sam_angle_hand_calculated_zero_norm_and_overlap() -> None:
    ref = np.array([1.0, 0.0, 1.0, 0.0], dtype=np.float32)
    active = np.array([True, True, True, True], dtype=bool)
    # Pixel 0: exact parallel (2x ref) -> 0.0 rad
    # Pixel 1: [1, 1, 0, 0] -> dot=1, ||p||=sqrt(2), ||r||=sqrt(2) -> cos=0.5 -> pi/3 rad
    # Pixel 2: zero norm -> NaN
    # Pixel 3: only 2 valid bands (< min_valid_bands=3) -> NaN
    cube = np.array(
        [
            [
                [2.0, 0.0, 2.0, 0.0],
                [1.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 0.0, 0.0],
                [1.0, 1.0, np.nan, np.nan],
            ]
        ],
        dtype=np.float32,
    )
    angles = compute_sam_angle(cube, ref, active, min_valid_bands=3)
    assert angles[0, 0] == pytest.approx(0.0, abs=1e-6)
    assert angles[0, 1] == pytest.approx(np.pi / 3.0, abs=1e-6)
    assert np.isnan(angles[0, 2])
    assert np.isnan(angles[0, 3])


@pytest.mark.unit
def test_confounder_mask_precedence_and_stressed_crop_survival() -> None:
    s2_bands = list(get_sentinel2_spectral_bands())
    centers = get_sentinel2_band_centers_nm()
    wl = [centers[b] for b in s2_bands]
    idx = {b: i for i, b in enumerate(s2_bands)}

    def _vec(vals: dict[str, float]) -> list[float]:
        out = [0.10] * len(s2_bands)
        for k, v in vals.items():
            out[idx[k]] = v
        return out

    # 9-pixel scenario in a 1x9 strip
    pixels = [
        # 0: NoData (SCL=0)
        _vec({"B02": 0.05, "B03": 0.06, "B04": 0.05, "B08": 0.35}),
        # 1: Cloud (SCL=9)
        _vec({"B02": 0.45, "B03": 0.45, "B04": 0.45, "B08": 0.46, "B11": 0.30}),
        # 2: Shadow (SCL=3)
        _vec({"B02": 0.02, "B03": 0.02, "B04": 0.02, "B08": 0.05}),
        # 3: Water (SCL=6)
        _vec({"B02": 0.05, "B03": 0.06, "B04": 0.03, "B08": 0.01, "B11": 0.005}),
        # 4: Snow (SCL=11)
        _vec({"B02": 0.65, "B03": 0.65, "B04": 0.65, "B08": 0.60, "B11": 0.05}),
        # 5: Bright Roof (SCL=5, high blue/red/visible/SWIR1, low NDVI, no history)
        _vec({
            "B02": 0.24, "B03": 0.26, "B04": 0.28, "B05": 0.27,
            "B08": 0.30, "B8A": 0.30, "B11": 0.25, "B12": 0.22,
        }),
        # 6: Bare Soil (SCL=5, low NDVI/NDRE, high BSI, no history)
        _vec({
            "B02": 0.08, "B03": 0.11, "B04": 0.15, "B05": 0.16,
            "B08": 0.20, "B8A": 0.20, "B11": 0.28, "B12": 0.24,
        }),
        # 7: Stressed crop with moderate NDVI (~0.33, red=0.14 >= 0.12)
        _vec({
            "B02": 0.05, "B03": 0.08, "B04": 0.14, "B05": 0.16,
            "B08": 0.28, "B8A": 0.29, "B11": 0.24, "B12": 0.15,
        }),
        # 8: Severely stressed crop with low NDVI (~0.16) rescued by historical crop NDVI
        _vec({
            "B02": 0.08, "B03": 0.10, "B04": 0.15, "B05": 0.16,
            "B08": 0.21, "B8A": 0.21, "B11": 0.26, "B12": 0.20,
        }),
    ]
    cube = np.array([pixels], dtype=np.float32)
    scl = np.array([[0, 9, 3, 6, 11, 5, 5, 4, 5]], dtype=np.uint8)
    valid_data = np.array([[0, 1, 1, 1, 1, 1, 1, 1, 1]], dtype=bool)
    hist_ndvi = np.array(
        [[np.nan, np.nan, np.nan, np.nan, np.nan, 0.12, 0.14, 0.48, 0.55]],
        dtype=np.float32,
    )

    engine = SpectralScienceEngine()
    res1 = engine.analyze_array(
        cube_bip=cube,
        quality_class=scl,
        valid_data_mask=valid_data,
        sensor="sentinel2",
        band_names=s2_bands,
        wavelengths_nm=wl,
        good_wavelengths=[True] * len(s2_bands),
        historical_max_ndvi=hist_ndvi,
    )
    res2 = engine.analyze_array(
        cube_bip=cube,
        quality_class=scl,
        valid_data_mask=valid_data,
        sensor="sentinel2",
        band_names=s2_bands,
        wavelengths_nm=wl,
        good_wavelengths=[True] * len(s2_bands),
        historical_max_ndvi=hist_ndvi,
    )
    assert np.array_equal(res1.masks.bitmask, res2.masks.bitmask)

    assert "NODATA_OR_DEFECTIVE" in decode_reason_bitmask(int(res1.masks.bitmask[0, 0]))
    assert "CLOUD_MASKED" in decode_reason_bitmask(int(res1.masks.bitmask[0, 1]))
    assert "CLOUD_OR_CAST_SHADOW" in decode_reason_bitmask(int(res1.masks.bitmask[0, 2]))
    assert "WATER_BODY_EXCLUDED" in decode_reason_bitmask(int(res1.masks.bitmask[0, 3]))
    assert "SNOW_OR_ICE_EXCLUDED" in decode_reason_bitmask(int(res1.masks.bitmask[0, 4]))
    assert "BRIGHT_ROOF_OR_IMPERVIOUS" in decode_reason_bitmask(int(res1.masks.bitmask[0, 5]))
    assert "BARE_SOIL_OR_FALLOW" in decode_reason_bitmask(int(res1.masks.bitmask[0, 6]))

    # Both stressed crop pixels survive confounder rejection
    assert bool(res1.masks.eligible_mask[0, 7]) is True
    assert bool(res1.masks.eligible_mask[0, 8]) is True
    assert int(res1.severity.category_code[0, 7]) >= 2
    assert int(res1.severity.category_code[0, 8]) >= 3

    # Naive red baseline false-alarms on bright roof (5) and bare soil (6)
    assert bool(res1.naive_baseline_flagged[0, 5]) is True
    assert bool(res1.naive_baseline_flagged[0, 6]) is True
    assert bool(res1.masks.eligible_mask[0, 5]) is False
    assert bool(res1.masks.eligible_mask[0, 6]) is False


@pytest.mark.unit
def test_raw_spectrum_retained_for_rejected_pixels_via_science_engine(tmp_path: Path) -> None:
    s2_bands = list(get_sentinel2_spectral_bands())
    centers = get_sentinel2_band_centers_nm()
    wl = [centers[b] for b in s2_bands]

    cube_bip = np.full((2, 2, len(s2_bands)), 0.35, dtype=np.float32)
    q_class = np.full((2, 2), 9, dtype=np.uint8)  # Cloud High Probability
    valid_mask = np.ones((2, 2), dtype=np.uint8)
    transform = from_origin(282000.0, 2335000.0, 20.0, 20.0)
    t = transform

    store = CubeStore(tmp_path)
    meta = NormalizedCubeMetadata(
        scene_id="sentinel2:S2_TEST_REJECTED",
        sensor="sentinel2",
        product="S2MSI2A",
        version="05.11",
        acquired_at=datetime(2026, 1, 15, 5, 20, 49, tzinfo=UTC),
        normalized_at=datetime.now(UTC),
        pipeline_version="0.1.3-normalization",
        crs="EPSG:32644",
        transform=(t.a, t.b, t.c, t.d, t.e, t.f),
        width=2,
        height=2,
        band_count=len(s2_bands),
        analysis_resolution_m=20.0,
        native_resolutions_m={b: 20.0 for b in s2_bands},
        bands=s2_bands,
        wavelengths_nm=wl,
        good_wavelengths=[True] * len(s2_bands),
        bbox_wgs84=(78.9, 21.0, 78.91, 21.01),
        quality_layer="SCL",
        reflectance_mmap_path="",
        quality_tif_path="",
        cube_meta_path="",
        reflectance_sha256="",
        quality_sha256="",
    )
    saved = store.write_cube(
        metadata=meta,
        reflectance_bip=cube_bip,
        quality_class=q_class,
        valid_mask=valid_mask,
    )
    handle = store.open_handle(saved)
    try:
        lon, lat = rowcol_to_lonlat(0, 0, crs=saved.crs, transform=transform)
        px = SpectralScienceEngine().analyze_pixel(handle, lon, lat)
        assert px.analysis_status == "excluded"
        assert "CLOUD_MASKED" in px.rejection_reasons
        assert px.severity_category == "unknown"
        assert len(px.raw_spectrum.samples) == 12
        assert px.raw_spectrum.samples[0].reflectance == pytest.approx(0.35, abs=1e-5)
    finally:
        store.close_all()
