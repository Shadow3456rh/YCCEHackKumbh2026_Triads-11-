"""FastAPI endpoint exposing Open-Meteo weather intelligence aligned to satellite scenes."""

from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, Request

from app.schemas.weather import WeatherContextResponse
from app.weather.service import WeatherService

router = APIRouter(prefix="/weather", tags=["weather"])


def _get_weather_service(request: Request) -> WeatherService:
    svc = getattr(request.app.state, "weather_service", None)
    if svc is None:
        settings = request.app.state.settings
        cache_dir = settings.data_dir / "cache" / "weather"
        svc = WeatherService(cache_dir=cache_dir)
        request.app.state.weather_service = svc
    return svc


@router.get("", response_model=WeatherContextResponse)
def get_weather_context(
    request: Request,
    lat: Annotated[float, Query(ge=-90.0, le=90.0)],
    lon: Annotated[float, Query(ge=-180.0, le=180.0)],
    target_date: Annotated[date | None, Query(alias="date")] = None,
    days: Annotated[int, Query(ge=7, le=60)] = 30,
    scene_id: Annotated[str | None, Query(max_length=300)] = None,
) -> WeatherContextResponse:
    """Return real Open-Meteo rainfall, temperature, and ET0 history aligned to a satellite pass."""
    svc = _get_weather_service(request)
    return svc.get_weather_context(
        lat=lat,
        lon=lon,
        target_date=target_date,
        days=days,
        scene_id=scene_id,
    )
