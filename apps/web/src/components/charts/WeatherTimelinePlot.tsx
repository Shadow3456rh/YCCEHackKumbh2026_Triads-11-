"use client";

import React, { memo, useMemo, useState } from "react";
import type { DailyWeatherPoint } from "@/lib/api/weather";

interface WeatherTimelinePlotProps {
  daily: DailyWeatherPoint[];
  targetDate: string;
  compact?: boolean;
}

const CHART_W = 620;
const MARGIN = { top: 20, right: 44, bottom: 30, left: 42 };

export const WeatherTimelinePlot = memo(function WeatherTimelinePlot({
  daily,
  targetDate,
  compact = false,
}: WeatherTimelinePlotProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const chartH = compact ? 175 : 210;
  const innerW = CHART_W - MARGIN.left - MARGIN.right;
  const innerH = chartH - MARGIN.top - MARGIN.bottom;

  const scale = useMemo(() => {
    const temps = daily.flatMap((d) =>
      [d.temp_max_c, d.temp_min_c].filter((v): v is number => v !== null),
    );
    const rains = daily
      .map((d) => d.precipitation_mm)
      .filter((v): v is number => v !== null);

    const minT = temps.length ? Math.floor(Math.min(...temps) - 2) : 10;
    const maxT = temps.length ? Math.ceil(Math.max(...temps) + 2) : 40;
    const safeTempSpan = Math.max(1, maxT - minT);

    const maxRain = Math.max(10, rains.length ? Math.ceil(Math.max(...rains) * 1.15) : 10);

    const xAt = (idx: number) => {
      if (daily.length <= 1) return MARGIN.left + innerW / 2;
      return MARGIN.left + (idx / (daily.length - 1)) * innerW;
    };
    const yTemp = (t: number) =>
      MARGIN.top + innerH - ((t - minT) / safeTempSpan) * innerH;
    const yRain = (r: number) =>
      MARGIN.top + innerH - (Math.max(0, r) / maxRain) * innerH;

    return { minT, maxT, maxRain, xAt, yTemp, yRain };
  }, [daily, innerH, innerW]);

  if (daily.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl bg-atlas-bg/60 text-xs text-atlas-muted">
        No daily weather observations available.
      </div>
    );
  }

  const maxLinePath = daily
    .map((pt, i) => {
      if (pt.temp_max_c === null) return null;
      return `${i === 0 ? "M" : "L"}${scale.xAt(i).toFixed(1)},${scale.yTemp(pt.temp_max_c).toFixed(1)}`;
    })
    .filter(Boolean)
    .join(" ");

  const minLinePath = daily
    .map((pt, i) => {
      if (pt.temp_min_c === null) return null;
      return `${i === 0 ? "M" : "L"}${scale.xAt(i).toFixed(1)},${scale.yTemp(pt.temp_min_c).toFixed(1)}`;
    })
    .filter(Boolean)
    .join(" ");

  const passIdx = daily.findIndex((d) => d.is_satellite_pass || d.date === targetDate);
  const barW = Math.max(4, Math.min(14, (innerW / Math.max(1, daily.length)) * 0.62));
  const hovered = hoverIdx !== null ? daily[hoverIdx] : null;
  const tempTicks = [scale.minT, Math.round((scale.minT + scale.maxT) / 2), scale.maxT];
  const rainTicks = [0, Math.round(scale.maxRain / 2), scale.maxRain];
  const dateTickIndices = Array.from(
    new Set([0, Math.floor(daily.length / 3), Math.floor((daily.length * 2) / 3), daily.length - 1]),
  );

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-atlas-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm bg-[#2457D6]/70" />
            Rainfall (mm)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-[#DD751E]" />
            Max °C
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-[#0284C7]" />
            Min °C
          </span>
          {passIdx >= 0 && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-0.5 bg-[#142033]" />
              Satellite Pass
            </span>
          )}
        </div>
        {hovered && (
          <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-text">
            {hovered.date} · Rain {hovered.precipitation_mm ?? "—"} mm · Max{" "}
            {hovered.temp_max_c ?? "—"}°C / Min {hovered.temp_min_c ?? "—"}°C
            {hovered.et0_mm !== null ? ` · ET₀ ${hovered.et0_mm} mm` : ""}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${CHART_W} ${chartH}`}
        role="img"
        aria-label={`Rainfall and temperature history ending ${targetDate}`}
        className="h-auto w-full select-none overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Horizontal gridlines & left temperature axis */}
        {tempTicks.map((t) => {
          const y = scale.yTemp(t);
          return (
            <g key={`t-${t}`}>
              <line
                x1={MARGIN.left}
                x2={CHART_W - MARGIN.right}
                y1={y}
                y2={y}
                stroke="#DCE3EB"
                strokeDasharray="3 3"
              />
              <text
                x={MARGIN.left - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-[#526174] font-mono text-[9px]"
              >
                {t}°C
              </text>
            </g>
          );
        })}

        {/* Right rainfall axis labels */}
        {rainTicks.map((r) => {
          const y = scale.yRain(r);
          return (
            <text
              key={`r-${r}`}
              x={CHART_W - MARGIN.right + 6}
              y={y + 3}
              textAnchor="start"
              className="fill-[#2457D6] font-mono text-[9px]"
            >
              {r}mm
            </text>
          );
        })}

        {/* Rainfall bars */}
        {daily.map((pt, i) => {
          if (pt.precipitation_mm === null || pt.precipitation_mm <= 0) return null;
          const x = scale.xAt(i) - barW / 2;
          const y = scale.yRain(pt.precipitation_mm);
          const h = Math.max(2, MARGIN.top + innerH - y);
          return (
            <rect
              key={`bar-${pt.date}`}
              x={x}
              y={y}
              width={barW}
              height={h}
              rx={2}
              fill={hoverIdx === i ? "#1D4ED8" : "#2457D6"}
              opacity={hoverIdx === i ? 0.9 : 0.55}
            />
          );
        })}

        {/* Min temperature dashed curve */}
        {minLinePath && (
          <path
            d={minLinePath}
            fill="none"
            stroke="#0284C7"
            strokeWidth={1.6}
            strokeDasharray="4 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Max temperature solid curve */}
        {maxLinePath && (
          <path
            d={maxLinePath}
            fill="none"
            stroke="#DD751E"
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Satellite observation vertical marker */}
        {passIdx >= 0 && (
          <g>
            <line
              x1={scale.xAt(passIdx)}
              x2={scale.xAt(passIdx)}
              y1={MARGIN.top - 4}
              y2={MARGIN.top + innerH}
              stroke="#142033"
              strokeWidth={1.4}
              strokeDasharray="3 2"
            />
            <circle
              cx={scale.xAt(passIdx)}
              cy={MARGIN.top - 4}
              r={3.5}
              fill="#2457D6"
              stroke="#FFFFFF"
              strokeWidth={1.2}
            />
            <text
              x={Math.min(CHART_W - MARGIN.right - 2, scale.xAt(passIdx) - 4)}
              y={MARGIN.top - 9}
              textAnchor="end"
              className="fill-[#142033] font-mono text-[8.5px] font-semibold"
            >
              Pass {targetDate.slice(5)}
            </text>
          </g>
        )}

        {/* Hover vertical crosshair */}
        {hoverIdx !== null && (
          <line
            x1={scale.xAt(hoverIdx)}
            x2={scale.xAt(hoverIdx)}
            y1={MARGIN.top}
            y2={MARGIN.top + innerH}
            stroke="#2457D6"
            strokeWidth={1}
            opacity={0.45}
          />
        )}

        {/* Date ticks */}
        {dateTickIndices.map((idx) => {
          const pt = daily[idx];
          if (!pt) return null;
          return (
            <text
              key={`dt-${idx}`}
              x={scale.xAt(idx)}
              y={chartH - 8}
              textAnchor={
                idx === 0 ? "start" : idx === daily.length - 1 ? "end" : "middle"
              }
              className="fill-[#526174] font-mono text-[9px]"
            >
              {pt.date.slice(5)}
            </text>
          );
        })}

        {/* Transparent hover hit strips */}
        {daily.map((pt, i) => {
          const step = innerW / Math.max(1, daily.length - 1);
          const x = scale.xAt(i) - step / 2;
          return (
            <rect
              key={`hit-${pt.date}`}
              x={Math.max(MARGIN.left, x)}
              y={MARGIN.top}
              width={Math.max(8, step)}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
            />
          );
        })}
      </svg>
    </div>
  );
});
