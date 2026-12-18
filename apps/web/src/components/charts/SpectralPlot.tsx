"use client";

import React, { memo, useEffect, useMemo, useState } from "react";
import { HelpCircle } from "lucide-react";
import type {
  PixelReferenceSpectrum,
  PixelSample,
  SensorType,
} from "@/lib/api/types";
import { describeWavelengthBand } from "@/lib/science/plain-language";

interface SpectralPlotProps {
  sensor: SensorType | null;
  samples: PixelSample[];
  reference: PixelReferenceSpectrum | null;
  requestId: number;
  onRenderComplete?: (requestId: number, paintTs: number) => void;
}

const CHART_WIDTH = 560;
const CHART_HEIGHT = 270;
const MARGIN = { top: 18, right: 16, bottom: 40, left: 52 };
const INNER_W = CHART_WIDTH - MARGIN.left - MARGIN.right;
const INNER_H = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;

function isValidBandSample(sample: PixelSample): boolean {
  if (sample.reflectance === null || !Number.isFinite(sample.reflectance)) {
    return false;
  }
  return !sample.quality_flags.some(
    (flag) => flag === "nodata" || flag === "invalid_wavelength",
  );
}

function buildSegmentedPaths(
  points: Array<{ x: number; y: number; valid: boolean }>,
): string[] {
  const paths: string[] = [];
  let current: string[] = [];

  for (const pt of points) {
    if (!pt.valid) {
      if (current.length >= 2) {
        paths.push(current.join(" "));
      }
      current = [];
      continue;
    }
    const cmd = current.length === 0 ? "M" : "L";
    current.push(`${cmd}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
  }

  if (current.length >= 2) {
    paths.push(current.join(" "));
  }
  return paths;
}

export const SpectralPlot = memo(function SpectralPlot({
  sensor,
  samples,
  reference,
  requestId,
  onRenderComplete,
}: SpectralPlotProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [showGuide, setShowGuide] = useState<boolean>(false);

  useEffect(() => {
    setHoveredIdx(null);
  }, [requestId]);

  useEffect(() => {
    if (requestId <= 0 || !onRenderComplete) return;
    let rafId = 0;
    rafId = window.requestAnimationFrame(() => {
      onRenderComplete(requestId, performance.now());
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [samples, requestId, onRenderComplete]);

  const geometry = useMemo(() => {
    if (samples.length === 0) {
      return null;
    }

    const sortedSamples = [...samples].sort(
      (a, b) => a.wavelength_nm - b.wavelength_nm,
    );

    const allWavelengths = sortedSamples.map((s) => s.wavelength_nm);
    if (reference && reference.wavelengths_nm.length > 0) {
      allWavelengths.push(...reference.wavelengths_nm);
    }

    const minWl =
      sensor === "sentinel2"
        ? 400
        : Math.max(350, Math.floor((Math.min(...allWavelengths) - 40) / 50) * 50);
    const maxWl =
      sensor === "sentinel2"
        ? 2300
        : Math.min(2550, Math.ceil((Math.max(...allWavelengths) + 40) / 50) * 50);

    const validValues: number[] = [];
    for (const s of sortedSamples) {
      if (s.reflectance !== null && Number.isFinite(s.reflectance)) {
        validValues.push(s.reflectance);
      }
    }
    if (reference) {
      for (const r of reference.reflectance) {
        if (Number.isFinite(r)) {
          validValues.push(r);
        }
      }
    }

    const maxReflRaw = validValues.length > 0 ? Math.max(...validValues) : 0.4;
    const minReflRaw = validValues.length > 0 ? Math.min(...validValues, 0) : 0;
    const yMin = minReflRaw < 0 ? Math.max(-0.2, Math.floor(minReflRaw * 10) / 10) : 0;
    const yMax = Math.max(0.45, Math.min(1.2, Math.ceil(maxReflRaw * 11.5) / 10));

    const scaleX = (wl: number) =>
      MARGIN.left + ((wl - minWl) / Math.max(1, maxWl - minWl)) * INNER_W;
    const scaleY = (refl: number) =>
      MARGIN.top +
      INNER_H -
      ((refl - yMin) / Math.max(0.01, yMax - yMin)) * INNER_H;

    const plottedSamples = sortedSamples.map((sample) => {
      const valid = isValidBandSample(sample);
      const clampedY =
        sample.reflectance !== null && Number.isFinite(sample.reflectance)
          ? scaleY(Math.min(yMax, Math.max(yMin, sample.reflectance)))
          : scaleY(yMin);
      return {
        sample,
        valid,
        x: scaleX(sample.wavelength_nm),
        y: clampedY,
      };
    });

    const measuredSegments = buildSegmentedPaths(
      plottedSamples.map((p) => ({ x: p.x, y: p.y, valid: p.valid })),
    );

    const referencePath =
      reference && reference.wavelengths_nm.length > 0
        ? buildSegmentedPaths(
            reference.wavelengths_nm
              .map((wl, i) => ({
                wl,
                refl: reference.reflectance[i],
              }))
              .sort((a, b) => a.wl - b.wl)
              .map((item) => ({
                x: scaleX(item.wl),
                y: scaleY(Math.min(yMax, Math.max(yMin, item.refl ?? 0))),
                valid: Number.isFinite(item.refl),
              })),
          )
        : [];

    const xTicks =
      sensor === "sentinel2"
        ? [443, 560, 665, 842, 1610, 2190]
        : [400, 700, 1000, 1400, 1800, 2200, 2500].filter(
            (t) => t >= minWl && t <= maxWl,
          );

    const yTickCount = 4;
    const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => {
      const val = yMin + ((yMax - yMin) * i) / yTickCount;
      return { val, y: scaleY(val) };
    });

    const redEdgeStart = scaleX(Math.max(minWl, 680));
    const redEdgeEnd = scaleX(Math.min(maxWl, 880));

    const zoneMarkers = [
      { label: "Visible", wl: 550 },
      { label: "Red Edge", wl: 740 },
      { label: "NIR", wl: 880 },
      { label: "SWIR Water", wl: 1750 },
    ]
      .filter((z) => z.wl >= minWl + 30 && z.wl <= maxWl - 40)
      .map((z) => ({ label: z.label, x: scaleX(z.wl) }));

    return {
      minWl,
      maxWl,
      yMin,
      yMax,
      plottedSamples,
      measuredSegments,
      referencePath,
      xTicks,
      yTicks,
      redEdgeStart,
      redEdgeEnd,
      zoneMarkers,
    };
  }, [sensor, samples, reference]);

  const activeSample =
    hoveredIdx !== null && geometry
      ? geometry.plottedSamples[hoveredIdx]?.sample ?? null
      : null;

  const activeBandInfo = activeSample
    ? describeWavelengthBand(activeSample.wavelength_nm, activeSample.band_id)
    : null;

  if (!geometry) {
    return (
      <div
        data-testid="spectral-plot-empty"
        data-request-id={requestId}
        className="flex h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-atlas-border bg-atlas-bg/60 p-4 text-center text-xs text-atlas-muted"
      >
        <p className="font-medium text-atlas-text">No spectrum loaded</p>
        <p className="mt-1 max-w-sm">
          Click a covered pixel or enter Lon/Lat to view calibrated band
          reflectance.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="spectral-plot"
      data-request-id={requestId}
      data-sensor={sensor ?? "unknown"}
      className="rounded-lg border border-atlas-border bg-atlas-surface p-2.5"
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-atlas-text">
          {sensor === "sentinel2"
            ? "Sentinel-2 L2A Reflectance (12 bands)"
            : "NASA EMIT L2A Reflectance"}
        </span>
        <div className="flex flex-wrap items-center gap-3 text-atlas-muted">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-atlas-primary" />
            <span>Your Pixel</span>
          </span>
          {reference && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-0.5 w-3 border-t border-dashed border-atlas-muted" />
              <span>Healthy Crop Ref</span>
            </span>
          )}
          <button
            type="button"
            aria-expanded={showGuide}
            onClick={() => setShowGuide((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-atlas-border bg-atlas-bg px-1.5 py-0.5 text-[10px] font-medium text-atlas-primary hover:border-atlas-primary/50"
          >
            <HelpCircle className="h-3 w-3" aria-hidden="true" />
            <span>{showGuide ? "Hide Guide" : "How to read"}</span>
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label="Measured spectral reflectance versus wavelength chart"
      >
        {/* Red-edge / NIR highlight band */}
        {geometry.redEdgeEnd > geometry.redEdgeStart && (
          <rect
            x={geometry.redEdgeStart}
            y={MARGIN.top}
            width={geometry.redEdgeEnd - geometry.redEdgeStart}
            height={INNER_H}
            fill="#2457D6"
            fillOpacity={0.05}
          />
        )}

        {/* Subtle spectral zone labels along top of plot */}
        {geometry.zoneMarkers.map((zone) => (
          <text
            key={zone.label}
            x={zone.x}
            y={MARGIN.top + 10}
            textAnchor="middle"
            fontSize="8.5"
            className="fill-atlas-muted font-medium"
            opacity={0.85}
          >
            {zone.label}
          </text>
        ))}

        {/* Horizontal gridlines & Y ticks */}
        {geometry.yTicks.map((tick) => (
          <g key={tick.val.toFixed(4)}>
            <line
              x1={MARGIN.left}
              y1={tick.y}
              x2={CHART_WIDTH - MARGIN.right}
              y2={tick.y}
              stroke="#DCE3EB"
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 6}
              y={tick.y + 3}
              textAnchor="end"
              fontSize="10"
              className="tabular-mono fill-atlas-muted"
            >
              {tick.val.toFixed(2)}
            </text>
          </g>
        ))}

        {/* X axis line & ticks */}
        <line
          x1={MARGIN.left}
          y1={MARGIN.top + INNER_H}
          x2={CHART_WIDTH - MARGIN.right}
          y2={MARGIN.top + INNER_H}
          stroke="#DCE3EB"
          strokeWidth={1.2}
        />
        {geometry.xTicks.map((wl) => {
          const x =
            MARGIN.left +
            ((wl - geometry.minWl) /
              Math.max(1, geometry.maxWl - geometry.minWl)) *
              INNER_W;
          return (
            <g key={wl}>
              <line
                x1={x}
                y1={MARGIN.top + INNER_H}
                x2={x}
                y2={MARGIN.top + INNER_H + 4}
                stroke="#DCE3EB"
                strokeWidth={1}
              />
              <text
                x={x}
                y={MARGIN.top + INNER_H + 16}
                textAnchor="middle"
                fontSize="10"
                className="tabular-mono fill-atlas-muted"
              >
                {wl}
              </text>
            </g>
          );
        })}

        {/* Axis labels */}
        <text
          x={MARGIN.left + INNER_W / 2}
          y={CHART_HEIGHT - 6}
          textAnchor="middle"
          fontSize="10"
          className="fill-atlas-muted"
        >
          Wavelength (nm)
        </text>
        <text
          x={14}
          y={MARGIN.top + INNER_H / 2}
          textAnchor="middle"
          fontSize="10"
          transform={`rotate(-90 14 ${MARGIN.top + INNER_H / 2})`}
          className="fill-atlas-muted"
        >
          Reflectance (unitless)
        </text>

        {/* Reference curve */}
        {geometry.referencePath.map((d, idx) => (
          <path
            key={`ref-${idx}`}
            d={d}
            fill="none"
            stroke="#526174"
            strokeWidth={1.4}
            strokeDasharray="5 4"
            opacity={0.8}
          />
        ))}

        {/* Measured segments with breaks across missing/invalid bands */}
        {geometry.measuredSegments.map((d, idx) => (
          <path
            key={`meas-${idx}`}
            d={d}
            fill="none"
            stroke="#2457D6"
            strokeWidth={sensor === "sentinel2" ? 1.5 : 1.75}
            strokeDasharray={sensor === "sentinel2" ? "2 2" : undefined}
          />
        ))}

        {/* Individual measured band markers */}
        {geometry.plottedSamples.map((pt, idx) => {
          const isHovered = hoveredIdx === idx;
          if (!pt.valid) {
            return (
              <g
                key={pt.sample.band_id}
                data-testid="spectral-point"
                data-band-id={pt.sample.band_id}
                data-wavelength-nm={pt.sample.wavelength_nm}
                data-reflectance="null"
                data-valid="false"
                tabIndex={0}
                onMouseEnter={() => setHoveredIdx(idx)}
                onFocus={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer focus:outline-none"
              >
                <line
                  x1={pt.x - 3}
                  y1={MARGIN.top + INNER_H - 7}
                  x2={pt.x + 3}
                  y2={MARGIN.top + INNER_H - 1}
                  stroke="#526174"
                  strokeWidth={1.3}
                />
                <line
                  x1={pt.x + 3}
                  y1={MARGIN.top + INNER_H - 7}
                  x2={pt.x - 3}
                  y2={MARGIN.top + INNER_H - 1}
                  stroke="#526174"
                  strokeWidth={1.3}
                />
              </g>
            );
          }

          return (
            <circle
              key={pt.sample.band_id}
              cx={pt.x}
              cy={pt.y}
              r={
                sensor === "sentinel2"
                  ? isHovered
                    ? 5.5
                    : 3.8
                  : isHovered
                    ? 4
                    : 1.8
              }
              fill={isHovered ? "#142033" : "#2457D6"}
              stroke="#FFFFFF"
              strokeWidth={sensor === "sentinel2" ? 1.2 : 0.6}
              data-testid="spectral-point"
              data-band-id={pt.sample.band_id}
              data-wavelength-nm={pt.sample.wavelength_nm}
              data-reflectance={
                pt.sample.reflectance !== null
                  ? pt.sample.reflectance.toFixed(6)
                  : "null"
              }
              data-valid="true"
              tabIndex={0}
              onMouseEnter={() => setHoveredIdx(idx)}
              onFocus={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer focus:outline-none"
            />
          );
        })}
      </svg>

      {/* Band hover / truth bar */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-atlas-border pt-1.5 text-[11px]">
        {activeSample && activeBandInfo ? (
          <div className="space-y-0.5">
            <span className="tabular-mono block font-medium text-atlas-text">
              {activeSample.band_id} · {activeBandInfo.zone} ({activeSample.wavelength_nm} nm):{" "}
              {activeSample.reflectance !== null
                ? activeSample.reflectance.toFixed(4)
                : "unavailable"}{" "}
              [{activeSample.quality_flags.join(", ") || "ok"}]
            </span>
            <span className="block text-[10px] text-atlas-muted">
              {activeBandInfo.meaning}
            </span>
          </div>
        ) : (
          <span className="text-atlas-muted">
            {sensor === "sentinel2"
              ? "Hover any of the 12 blue dots to see what that light band tells us."
              : "Hover a point to inspect band quality."}
          </span>
        )}
        <span className="tabular-mono text-atlas-muted">
          {geometry.plottedSamples.filter((p) => p.valid).length}/
          {geometry.plottedSamples.length} valid bands
        </span>
      </div>

      {showGuide && (
        <div className="mt-2 space-y-1.5 rounded-md border border-atlas-border bg-atlas-bg/70 p-2.5 text-[11px] leading-relaxed text-atlas-muted">
          <p className="font-medium text-atlas-text">
            Quick Guide: Reading the Plant Light Curve
          </p>
          <p>
            <strong className="text-atlas-text">1. Visible Dip (490–665 nm):</strong>{" "}
            Healthy leaves absorb red light for photosynthesis, so the blue line stays low here.
          </p>
          <p>
            <strong className="text-atlas-text">2. Steep Red-Edge Jump (705–865 nm):</strong>{" "}
            Healthy leaf cells bounce Near-Infrared (NIR) light upward sharply. A flatter jump means weaker canopy vigor.
          </p>
          <p>
            <strong className="text-atlas-text">3. SWIR Moisture Dip (1610–2190 nm):</strong>{" "}
            Water inside leaves absorbs SWIR light; if the right side rises above the dashed healthy curve, crops may be drying out.
          </p>
        </div>
      )}
    </div>
  );
});
