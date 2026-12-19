"""Pydantic contracts for Open-Meteo weather intelligence and satellite time-series alignment."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

WeatherSignalKey = Literal[
    "heat_and_dry",
    "drought_watch",
    "heat_watch",
    "excess_rain",
    "adequate_moisture",
    "normal",
    "unavailable",
]


class DailyWeatherPoint(BaseModel):
    """Single UTC daily weather observation aligned to a satellite pass window."""

    date: str = Field(description="ISO date YYYY-MM-DD (UTC)")
    temp_max_c: float | None = None
    temp_min_c: float | None = None
    temp_mean_c: float | None = None
    precipitation_mm: float | None = None
    cumulative_precipitation_mm: float | None = None
    humidity_mean_pct: float | None = None
    et0_mm: float | None = None
    vpd_max_kpa: float | None = None
    is_satellite_pass: bool = False


class WeatherSummary(BaseModel):
    """Aggregated rainfall, temperature, and water-balance context metrics."""

    rainfall_7d_mm: float | None = None
    rainfall_14d_mm: float | None = None
    rainfall_30d_mm: float | None = None
    et0_14d_mm: float | None = None
    water_balance_14d_mm: float | None = None
    temp_mean_7d_c: float | None = None
    temp_max_7d_c: float | None = None
    temp_min_7d_c: float | None = None
    temp_max_30d_c: float | None = None
    mean_humidity_7d_pct: float | None = None
    max_vpd_7d_kpa: float | None = None
    dry_days_14d: int | None = None
    consecutive_dry_days: int | None = None
    heat_stress_days_30d: int | None = None
    stress_context_signal: WeatherSignalKey = "unavailable"
    stress_context_label: str = "Weather unavailable"
    context_summary: str = "Weather history is currently unavailable for this location."
    observed_days: int = 0
    window_days: int = 30


class WeatherOutlookDay(BaseModel):
    """Single upcoming daily forecast point from Open-Meteo."""

    date: str
    temp_max_c: float | None = None
    temp_min_c: float | None = None
    precipitation_mm: float | None = None
    rain_chance_pct: int | None = None


class WeatherContextResponse(BaseModel):
    """Aligned weather intelligence payload for a coordinate and satellite date."""

    available: bool
    source: str = "open-meteo"
    source_endpoint: str | None = None
    source_label: str = "Open-Meteo"
    cached: bool = False
    lat: float
    lon: float
    grid_lat: float | None = None
    grid_lon: float | None = None
    target_date: str
    window_start: str
    window_end: str
    scene_id: str | None = None
    selected_day: DailyWeatherPoint | None = None
    outlook: list[WeatherOutlookDay] = Field(default_factory=list)
    outlook_summary: str | None = None
    summary: WeatherSummary
    daily: list[DailyWeatherPoint] = Field(default_factory=list)
    disclaimer: str = (
        "Environmental weather context from gridded reanalysis/forecast data (Open-Meteo). "
        "Combine with satellite reflectance and field checks; not a standalone crop diagnosis."
    )
    error_message: str | None = None
    timing_ms: float = 0.0
