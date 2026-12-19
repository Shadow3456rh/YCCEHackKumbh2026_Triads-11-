"""Unit tests for Open-Meteo weather time-series alignment and caching."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

from app.weather.service import WeatherService, align_daily_weather


@pytest.mark.unit
def test_align_daily_weather_computes_real_water_balance_and_pass_marker() -> None:
    raw = {
        "time": [f"2025-12-{d:02d}" for d in range(1, 19)],
        "temperature_2m_max": [36.0] * 18,
        "temperature_2m_min": [21.0] * 18,
        "temperature_2m_mean": [28.0] * 18,
        "precipitation_sum": [0.0] * 17 + [2.0],
        "relative_humidity_2m_mean": [42.0] * 18,
        "et0_fao_evapotranspiration": [5.0] * 18,
    }
    points, summary = align_daily_weather(raw, target_date="2025-12-18", window_days=30)
    assert len(points) == 18
    assert points[-1].is_satellite_pass is True
    assert not any(p.is_satellite_pass for p in points[:-1])
    assert summary.rainfall_7d_mm == 2.0
    assert summary.rainfall_14d_mm == 2.0
    assert summary.et0_14d_mm == 70.0
    assert summary.water_balance_14d_mm == -68.0
    assert summary.heat_stress_days_30d == 18
    assert summary.consecutive_dry_days == 0
    assert summary.dry_days_14d == 13
    assert summary.stress_context_signal == "heat_and_dry"


@pytest.mark.unit
def test_weather_service_caches_and_fails_honestly(tmp_path: Path) -> None:
    calls = {"n": 0}

    def _fake_fetch(url: str, params: dict[str, object]) -> dict[str, object]:
        calls["n"] += 1
        return {
            "latitude": 21.1,
            "longitude": 79.0,
            "daily": {
                "time": ["2025-12-17", "2025-12-18"],
                "temperature_2m_max": [30.0, 31.0],
                "temperature_2m_min": [16.0, 17.0],
                "temperature_2m_mean": [23.0, 24.0],
                "precipitation_sum": [0.0, 1.5],
                "relative_humidity_2m_mean": [55.0, 58.0],
                "et0_fao_evapotranspiration": [3.5, 3.2],
            },
        }

    svc = WeatherService(cache_dir=tmp_path, fetch_fn=_fake_fetch)
    first = svc.get_weather_context(lat=21.08, lon=78.96, target_date=date(2025, 12, 18), days=30)
    second = svc.get_weather_context(lat=21.08, lon=78.96, target_date=date(2025, 12, 18), days=30)
    assert first.available is True
    assert first.cached is False
    assert second.cached is True
    assert calls["n"] == 1

    # Offline failure returns honest unavailable payload, never fabricated values.
    def _fail_fetch(url: str, params: dict[str, object]) -> dict[str, object]:
        raise RuntimeError("network offline")

    offline_svc = WeatherService(cache_dir=tmp_path / "offline", fetch_fn=_fail_fetch)
    bad = offline_svc.get_weather_context(lat=21.08, lon=78.96, target_date=date(2025, 12, 18), days=30)
    assert bad.available is False
    assert bad.daily == []
    assert bad.summary.rainfall_7d_mm is None
    assert bad.summary.stress_context_signal == "unavailable"
