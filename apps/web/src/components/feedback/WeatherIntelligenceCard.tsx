"use client";

import React from "react";
import { CloudRain, CloudSun, Droplets, Loader2, Sun } from "lucide-react";
import type {
  DailyWeatherPoint,
  WeatherContextResponse,
} from "@/lib/api/weather";

interface WeatherIntelligenceCardProps {
  data: WeatherContextResponse | null;
  loading: boolean;
  error?: string | null;
  compact?: boolean;
  title?: string;
}

function describeDay(day: DailyWeatherPoint | null): {
  label: string;
  dot: string;
} {
  if (!day) return { label: "Unavailable", dot: "#9BA8B7" };
  const rain = day.precipitation_mm ?? 0;
  const tmax = day.temp_max_c;
  if (rain >= 10) return { label: "Rainy", dot: "#2457D6" };
  if (rain >= 1) return { label: "Light rain", dot: "#0284C7" };
  if (tmax !== null && tmax >= 35) return { label: "Hot & dry", dot: "#B83232" };
  if (tmax !== null && tmax >= 30) return { label: "Warm & dry", dot: "#DD751E" };
  return { label: "Clear & dry", dot: "#2E7D32" };
}

function formatShortDay(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(5);
  return dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
}

export function WeatherIntelligenceCard({
  data,
  loading,
  error = null,
  title = "Weather",
}: WeatherIntelligenceCardProps) {
  const hasPayload = Boolean(data?.summary && Array.isArray(data?.daily));
  const selectedDay = hasPayload
    ? (data?.selected_day ??
        data?.daily.find((d) => d.date === data.target_date) ??
        data?.daily[data.daily.length - 1] ??
        null)
    : null;
  const outlook = hasPayload && Array.isArray(data?.outlook) ? data.outlook : [];
  const dayBadge = describeDay(selectedDay);

  return (
    <section
      aria-label="Weather summary"
      className="atlas-card space-y-3 bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-atlas-skySoft text-atlas-primary">
            <CloudSun className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-heading text-sm font-semibold text-atlas-text">
              {title}
            </h3>
            {hasPayload && data && (
              <p className="tabular-mono text-[10px] text-atlas-muted">
                {data.target_date} · {Math.abs(data.lat).toFixed(2)}°
                {data.lat >= 0 ? "N" : "S"}, {Math.abs(data.lon).toFixed(2)}°
                {data.lon >= 0 ? "E" : "W"}
              </p>
            )}
          </div>
        </div>

        {loading ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-atlas-skySoft px-2.5 py-1 text-[10px] font-medium text-atlas-primary">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            Loading…
          </span>
        ) : hasPayload && selectedDay ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-atlas-text shadow-sm">
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: dayBadge.dot }}
            />
            {dayBadge.label}
          </span>
        ) : null}
      </div>

      {loading && !hasPayload ? (
        <div className="h-20 animate-pulse rounded-2xl bg-atlas-bg" />
      ) : error || !hasPayload || !data?.available || !selectedDay ? (
        <div className="atlas-soft-panel px-3.5 py-2.5 text-[11px] text-atlas-muted">
          {error || "Weather data unavailable for this date."}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Selected Date Weather */}
          <div className="atlas-soft-panel flex flex-col justify-between gap-2 p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-atlas-muted">
              On {selectedDay.date}
            </p>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-1.5">
                <span className="tabular-mono font-heading text-2xl font-bold text-atlas-text">
                  {selectedDay.temp_max_c !== null
                    ? `${Math.round(selectedDay.temp_max_c)}°C`
                    : "—"}
                </span>
                {selectedDay.temp_min_c !== null && (
                  <span className="tabular-mono text-xs text-atlas-muted">
                    / {Math.round(selectedDay.temp_min_c)}° min
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-[11px] text-atlas-text">
                <span className="inline-flex items-center gap-1">
                  <CloudRain
                    className="h-3.5 w-3.5 text-atlas-primary"
                    aria-hidden="true"
                  />
                  <span className="tabular-mono font-medium">
                    {selectedDay.precipitation_mm !== null
                      ? `${selectedDay.precipitation_mm.toFixed(1)} mm`
                      : "—"}
                  </span>
                </span>
                {selectedDay.humidity_mean_pct !== null && (
                  <span className="inline-flex items-center gap-1">
                    <Droplets
                      className="h-3.5 w-3.5 text-atlas-primary"
                      aria-hidden="true"
                    />
                    <span className="tabular-mono font-medium">
                      {Math.round(selectedDay.humidity_mean_pct)}%
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Next 5 Days Forecast Estimate */}
          <div className="atlas-soft-panel flex flex-col justify-between gap-2 p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-atlas-muted">
              Expected Weather · Next 5 Days
            </p>
            {outlook.length > 0 ? (
              <>
                <div className="grid grid-cols-5 gap-1.5 text-center">
                  {outlook.map((day) => {
                    const rainy = (day.precipitation_mm ?? 0) >= 1.0;
                    return (
                      <div
                        key={day.date}
                        className="rounded-xl bg-white/85 px-1 py-1.5"
                      >
                        <p className="text-[9.5px] font-medium text-atlas-muted">
                          {formatShortDay(day.date)}
                        </p>
                        <div className="my-0.5 flex justify-center text-atlas-primary">
                          {rainy ? (
                            <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Sun className="h-3.5 w-3.5 text-[#DD751E]" aria-hidden="true" />
                          )}
                        </div>
                        <p className="tabular-mono text-[10.5px] font-semibold text-atlas-text">
                          {day.temp_max_c !== null
                            ? `${Math.round(day.temp_max_c)}°`
                            : "—"}
                        </p>
                        <p className="tabular-mono text-[9px] text-atlas-muted">
                          {day.rain_chance_pct !== null
                            ? `${day.rain_chance_pct}%`
                            : `${(day.precipitation_mm ?? 0).toFixed(0)}mm`}
                        </p>
                      </div>
                    );
                  })}
                </div>
                {data.outlook_summary && (
                  <p className="text-[11px] text-atlas-muted">
                    {data.outlook_summary}
                  </p>
                )}
              </>
            ) : (
              <p className="text-[11px] text-atlas-muted">
                Forecast outlook unavailable right now.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
