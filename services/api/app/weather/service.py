"""Real Open-Meteo historical/forecast weather fetcher and satellite alignment logic."""

from __future__ import annotations

import json
import threading
import time
import urllib.parse
import urllib.request
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from app.schemas.weather import (
    DailyWeatherPoint,
    WeatherContextResponse,
    WeatherOutlookDay,
    WeatherSignalKey,
    WeatherSummary,
)

OPEN_METEO_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

_ARCHIVE_DAILY_VARS = (
    "temperature_2m_max",
    "temperature_2m_min",
    "temperature_2m_mean",
    "precipitation_sum",
    "relative_humidity_2m_mean",
    "et0_fao_evapotranspiration",
)
_FORECAST_DAILY_VARS = (
    "temperature_2m_max",
    "temperature_2m_min",
    "temperature_2m_mean",
    "precipitation_sum",
    "relative_humidity_2m_mean",
    "et0_fao_evapotranspiration",
    "vapour_pressure_deficit_max",
)

_MEM_CACHE_TTL_S = 1800.0  # 30 min in-memory cache
_HISTORICAL_DISK_TTL_S = 7 * 86400.0  # 7 days for immutable past archive windows
_RECENT_DISK_TTL_S = 1800.0  # 30 min for recent/forecast windows


def _safe_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    if out != out:  # NaN check
        return None
    return round(out, 2)


def _mean(values: list[float | None]) -> float | None:
    valid = [v for v in values if v is not None]
    if not valid:
        return None
    return round(sum(valid) / len(valid), 1)


def _sum(values: list[float | None]) -> float | None:
    valid = [v for v in values if v is not None]
    if not valid:
        return None
    return round(sum(valid), 1)


def _max(values: list[float | None]) -> float | None:
    valid = [v for v in values if v is not None]
    if not valid:
        return None
    return round(max(valid), 1)


def _min(values: list[float | None]) -> float | None:
    valid = [v for v in values if v is not None]
    if not valid:
        return None
    return round(min(valid), 1)


def align_daily_weather(
    raw_daily: dict[str, list[Any]],
    *,
    target_date: str,
    window_days: int,
) -> tuple[list[DailyWeatherPoint], WeatherSummary]:
    """Align raw Open-Meteo daily arrays to a satellite observation date and compute metrics."""
    times = raw_daily.get("time") or []
    t_max = raw_daily.get("temperature_2m_max") or []
    t_min = raw_daily.get("temperature_2m_min") or []
    t_mean = raw_daily.get("temperature_2m_mean") or []
    precip = raw_daily.get("precipitation_sum") or []
    humidity = raw_daily.get("relative_humidity_2m_mean") or []
    et0 = raw_daily.get("et0_fao_evapotranspiration") or []
    vpd = raw_daily.get("vapour_pressure_deficit_max") or []

    def _at(arr: list[Any], idx: int) -> float | None:
        return _safe_float(arr[idx]) if idx < len(arr) else None

    points: list[DailyWeatherPoint] = []
    running_rain = 0.0
    has_any_rain = False

    for idx, day_str in enumerate(times):
        rain_val = _at(precip, idx)
        if rain_val is not None:
            running_rain += rain_val
            has_any_rain = True
        points.append(
            DailyWeatherPoint(
                date=str(day_str),
                temp_max_c=_at(t_max, idx),
                temp_min_c=_at(t_min, idx),
                temp_mean_c=_at(t_mean, idx),
                precipitation_mm=rain_val,
                cumulative_precipitation_mm=round(running_rain, 1) if has_any_rain else None,
                humidity_mean_pct=_at(humidity, idx),
                et0_mm=_at(et0, idx),
                vpd_max_kpa=_at(vpd, idx),
                is_satellite_pass=(str(day_str) == target_date),
            )
        )

    points.sort(key=lambda p: p.date)
    if not points:
        return [], WeatherSummary(window_days=window_days)

    last_7 = points[-7:]
    last_14 = points[-14:]
    last_30 = points[-30:]

    rain_7d = _sum([p.precipitation_mm for p in last_7])
    rain_14d = _sum([p.precipitation_mm for p in last_14])
    rain_30d = _sum([p.precipitation_mm for p in last_30])
    et0_14d = _sum([p.et0_mm for p in last_14])
    water_balance_14d = (
        round(rain_14d - et0_14d, 1)
        if (rain_14d is not None and et0_14d is not None)
        else None
    )

    temp_mean_7d = _mean([p.temp_mean_c for p in last_7])
    temp_max_7d = _max([p.temp_max_c for p in last_7])
    temp_min_7d = _min([p.temp_min_c for p in last_7])
    temp_max_30d = _max([p.temp_max_c for p in last_30])
    hum_7d = _mean([p.humidity_mean_pct for p in last_7])
    vpd_7d = _max([p.vpd_max_kpa for p in last_7])

    precip_14d_vals = [p.precipitation_mm for p in last_14 if p.precipitation_mm is not None]
    dry_days_14d = (
        sum(1 for v in precip_14d_vals if v < 1.0) if precip_14d_vals else None
    )

    consecutive_dry: int | None = None
    if any(p.precipitation_mm is not None for p in points):
        streak = 0
        for p in reversed(points):
            if p.precipitation_mm is None:
                continue
            if p.precipitation_mm < 1.0:
                streak += 1
            else:
                break
        consecutive_dry = streak

    tmax_30d_vals = [p.temp_max_c for p in last_30 if p.temp_max_c is not None]
    heat_days = (
        sum(1 for v in tmax_30d_vals if v >= 35.0) if tmax_30d_vals else None
    )

    # Honest, rule-based environmental context classification (never a crop diagnosis).
    signal: WeatherSignalKey = "normal"
    label = "Normal weather window"
    is_hot = (temp_max_7d is not None and temp_max_7d >= 35.0) or (
        heat_days is not None and heat_days >= 5
    )
    is_dry = (
        (rain_14d is not None and rain_14d < 5.0)
        or (water_balance_14d is not None and water_balance_14d <= -45.0)
    )
    is_wet = rain_7d is not None and rain_7d >= 80.0
    is_adequate = (
        rain_14d is not None and 20.0 <= rain_14d < 80.0 and not is_hot
    ) or (water_balance_14d is not None and water_balance_14d >= -15.0 and not is_hot)

    if is_hot and is_dry:
        signal = "heat_and_dry"
        label = "Heat & dry spell watch"
    elif is_dry:
        signal = "drought_watch"
        label = "Low rainfall watch"
    elif is_hot:
        signal = "heat_watch"
        label = "Heat stress watch"
    elif is_wet:
        signal = "excess_rain"
        label = "Heavy rainfall context"
    elif is_adequate:
        signal = "adequate_moisture"
        label = "Adequate moisture"

    # Build a crisp, farmer-friendly summary grounded strictly in real values.
    parts: list[str] = []
    if rain_14d is not None:
        parts.append(f"{rain_14d:.1f} mm rain in the 14 days before {target_date}")
    if temp_max_7d is not None:
        parts.append(f"peak temp {temp_max_7d:.1f}°C (last 7d)")
    if consecutive_dry is not None and consecutive_dry >= 5:
        parts.append(f"{consecutive_dry} consecutive dry days")
    if water_balance_14d is not None and water_balance_14d < -30:
        parts.append(f"evaporation exceeded rain by {abs(water_balance_14d):.0f} mm")

    if parts:
        base_sentence = ", ".join(parts).capitalize() + "."
        if signal in {"heat_and_dry", "drought_watch"}:
            advice = " Low rainfall may amplify any moisture stress seen in satellite scores."
        elif signal == "heat_watch":
            advice = " High temperatures can increase crop water demand even with normal leaf cover."
        elif signal == "excess_rain":
            advice = " Heavy rain may cause waterlogging or temporary field pooling."
        else:
            advice = " Check field soil moisture if satellite scores still flag stress."
        context_summary = base_sentence + advice
    else:
        signal = "unavailable"
        label = "Limited weather data"
        context_summary = "Open-Meteo returned sparse daily values for this window."

    return points, WeatherSummary(
        rainfall_7d_mm=rain_7d,
        rainfall_14d_mm=rain_14d,
        rainfall_30d_mm=rain_30d,
        et0_14d_mm=et0_14d,
        water_balance_14d_mm=water_balance_14d,
        temp_mean_7d_c=temp_mean_7d,
        temp_max_7d_c=temp_max_7d,
        temp_min_7d_c=temp_min_7d,
        temp_max_30d_c=temp_max_30d,
        mean_humidity_7d_pct=hum_7d,
        max_vpd_7d_kpa=vpd_7d,
        dry_days_14d=dry_days_14d,
        consecutive_dry_days=consecutive_dry,
        heat_stress_days_30d=heat_days,
        stress_context_signal=signal,
        stress_context_label=label,
        context_summary=context_summary,
        observed_days=len(points),
        window_days=window_days,
    )


def _fetch_open_meteo_json(url: str, params: dict[str, Any], *, timeout_s: float = 10.0) -> dict[str, Any]:
    qs = urllib.parse.urlencode(params)
    full_url = f"{url}?{qs}"
    req = urllib.request.Request(
        full_url,
        headers={"User-Agent": "SpectraEarth/1.0 (SDG-01 Orbital Planet Health Monitor)"},
    )
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
        return json.loads(resp.read().decode("utf-8"))


class WeatherService:
    """Cached Open-Meteo weather fetcher aligned to satellite observation dates."""

    def __init__(self, cache_dir: Path | None = None, *, fetch_fn: Any = None) -> None:
        self._cache_dir = cache_dir
        self._fetch_fn = fetch_fn or _fetch_open_meteo_json
        self._lock = threading.Lock()
        self._mem_cache: dict[str, tuple[float, WeatherContextResponse]] = {}
        if self._cache_dir is not None:
            self._cache_dir.mkdir(parents=True, exist_ok=True)

    def _cache_key(self, lat: float, lon: float, target_date: str, days: int) -> str:
        # 0.05° ≈ 5.5 km — matches Open-Meteo grid granularity without leaking exact plots.
        rlat = round(lat * 20.0) / 20.0
        rlon = round(lon * 20.0) / 20.0
        return f"om2_{rlat:.2f}_{rlon:.2f}_{target_date}_{days}d"

    def _fetch_outlook(
        self, lat: float, lon: float
    ) -> tuple[list[WeatherOutlookDay], str | None]:
        """Fetch real 5-day upcoming weather forecast from Open-Meteo (best-effort)."""
        try:
            payload = self._fetch_fn(
                OPEN_METEO_FORECAST_URL,
                {
                    "latitude": round(lat, 4),
                    "longitude": round(lon, 4),
                    "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max",
                    "forecast_days": 5,
                    "timezone": "UTC",
                },
            )
            daily = payload.get("daily") or {}
            times = daily.get("time") or []
            tmax = daily.get("temperature_2m_max") or []
            tmin = daily.get("temperature_2m_min") or []
            prcp = daily.get("precipitation_sum") or []
            prob = daily.get("precipitation_probability_max") or []
            days: list[WeatherOutlookDay] = []
            for idx, dstr in enumerate(times[:5]):
                p_raw = prob[idx] if idx < len(prob) else None
                days.append(
                    WeatherOutlookDay(
                        date=str(dstr),
                        temp_max_c=_safe_float(tmax[idx]) if idx < len(tmax) else None,
                        temp_min_c=_safe_float(tmin[idx]) if idx < len(tmin) else None,
                        precipitation_mm=_safe_float(prcp[idx]) if idx < len(prcp) else None,
                        rain_chance_pct=int(round(float(p_raw))) if p_raw is not None else None,
                    )
                )
            if not days:
                return [], None
            total_rain = sum(d.precipitation_mm or 0.0 for d in days)
            highs = [d.temp_max_c for d in days if d.temp_max_c is not None]
            lows = [d.temp_min_c for d in days if d.temp_min_c is not None]
            temp_part = (
                f"{min(lows):.0f}–{max(highs):.0f}°C"
                if highs and lows
                else "temps pending"
            )
            if total_rain >= 15.0:
                rain_part = f"rain likely (~{total_rain:.0f} mm)"
            elif total_rain >= 1.5:
                rain_part = f"light rain possible (~{total_rain:.1f} mm)"
            else:
                rain_part = "mostly dry"
            return days, f"Next 5 days: {temp_part}, {rain_part}."
        except Exception:
            return [], None

    def get_weather_context(
        self,
        *,
        lat: float,
        lon: float,
        target_date: date | None = None,
        days: int = 30,
        scene_id: str | None = None,
    ) -> WeatherContextResponse:
        t0 = time.perf_counter()
        today_utc = datetime.now(UTC).date()
        end_date = target_date or today_utc
        # Clamp future dates to today so we only report real observed/current weather.
        if end_date > today_utc:
            end_date = today_utc
        clamped_days = max(7, min(60, int(days)))
        start_date = end_date - timedelta(days=clamped_days - 1)
        target_iso = end_date.isoformat()
        start_iso = start_date.isoformat()

        key = self._cache_key(lat, lon, target_iso, clamped_days)
        is_historical = (today_utc - end_date).days > 7
        disk_ttl = _HISTORICAL_DISK_TTL_S if is_historical else _RECENT_DISK_TTL_S

        # 1. In-memory cache check
        with self._lock:
            entry = self._mem_cache.get(key)
            if entry is not None and (time.monotonic() - entry[0]) < _MEM_CACHE_TTL_S:
                cached_resp = entry[1]
                return cached_resp.model_copy(
                    update={
                        "cached": True,
                        "lat": round(lat, 5),
                        "lon": round(lon, 5),
                        "scene_id": scene_id,
                        "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                    }
                )

        # 2. Disk cache check
        disk_path = (self._cache_dir / f"{key}.json") if self._cache_dir else None
        if disk_path is not None and disk_path.exists():
            age_s = time.time() - disk_path.stat().st_mtime
            if age_s < disk_ttl:
                try:
                    raw = json.loads(disk_path.read_text(encoding="utf-8"))
                    parsed = WeatherContextResponse.model_validate(raw)
                    with self._lock:
                        self._mem_cache[key] = (time.monotonic(), parsed)
                    return parsed.model_copy(
                        update={
                            "cached": True,
                            "lat": round(lat, 5),
                            "lon": round(lon, 5),
                            "scene_id": scene_id,
                            "timing_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                        }
                    )
                except Exception:
                    pass

        # 3. Live Open-Meteo fetch (archive for older dates, forecast API for recent/current dates)
        archive_cutoff = today_utc - timedelta(days=5)
        use_archive = end_date < archive_cutoff

        try:
            if use_archive:
                payload = self._fetch_fn(
                    OPEN_METEO_ARCHIVE_URL,
                    {
                        "latitude": round(lat, 4),
                        "longitude": round(lon, 4),
                        "start_date": start_iso,
                        "end_date": target_iso,
                        "daily": ",".join(_ARCHIVE_DAILY_VARS),
                        "timezone": "UTC",
                    },
                )
                endpoint_label = "archive"
                source_label = "Open-Meteo ERA5 Reanalysis"
            else:
                payload = self._fetch_fn(
                    OPEN_METEO_FORECAST_URL,
                    {
                        "latitude": round(lat, 4),
                        "longitude": round(lon, 4),
                        "start_date": start_iso,
                        "end_date": target_iso,
                        "daily": ",".join(_FORECAST_DAILY_VARS),
                        "timezone": "UTC",
                    },
                )
                endpoint_label = "forecast"
                source_label = "Open-Meteo Recent Weather"

            daily_raw = payload.get("daily") or {}
            points, summary = align_daily_weather(
                daily_raw,
                target_date=target_iso,
                window_days=clamped_days,
            )
            selected_day = next(
                (p for p in points if p.date == target_iso),
                points[-1] if points else None,
            )
            outlook, outlook_summary = self._fetch_outlook(lat, lon)
            resp = WeatherContextResponse(
                available=bool(points),
                source="open-meteo",
                source_endpoint=endpoint_label,
                source_label=source_label,
                cached=False,
                lat=round(lat, 5),
                lon=round(lon, 5),
                grid_lat=_safe_float(payload.get("latitude")),
                grid_lon=_safe_float(payload.get("longitude")),
                target_date=target_iso,
                window_start=points[0].date if points else start_iso,
                window_end=points[-1].date if points else target_iso,
                scene_id=scene_id,
                selected_day=selected_day,
                outlook=outlook,
                outlook_summary=outlook_summary,
                summary=summary,
                daily=points,
                timing_ms=round((time.perf_counter() - t0) * 1000.0, 2),
            )

            if resp.available:
                with self._lock:
                    self._mem_cache[key] = (time.monotonic(), resp)
                if disk_path is not None:
                    try:
                        disk_path.write_text(
                            resp.model_dump_json(),
                            encoding="utf-8",
                        )
                    except Exception:
                        pass
            return resp

        except Exception as exc:
            return WeatherContextResponse(
                available=False,
                source="open-meteo",
                source_endpoint="archive" if use_archive else "forecast",
                source_label="Open-Meteo (unavailable)",
                cached=False,
                lat=round(lat, 5),
                lon=round(lon, 5),
                target_date=target_iso,
                window_start=start_iso,
                window_end=target_iso,
                scene_id=scene_id,
                summary=WeatherSummary(
                    window_days=clamped_days,
                    context_summary=(
                        "Could not reach Open-Meteo for weather context. "
                        "Satellite reflectance scores remain unaffected."
                    ),
                ),
                daily=[],
                error_message=str(exc),
                timing_ms=round((time.perf_counter() - t0) * 1000.0, 2),
            )
