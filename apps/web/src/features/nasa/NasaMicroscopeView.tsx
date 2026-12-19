"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Droplets,
  Leaf,
  RotateCcw,
  Sprout,
  Target,
} from "lucide-react";
import { SpectralPlot } from "@/components/charts/SpectralPlot";
import {
  AiRecommendationCard,
  type AiRecommendationData,
} from "@/components/feedback/AiRecommendationCard";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import { queryPixel } from "@/lib/api/runtime";
import type { PixelResponse } from "@/lib/api/types";
import { formatMetric, SEVERITY_COLORS, severityLabel } from "@/lib/formatters";
import { formatExclusionLabel } from "@/lib/science/plain-language";
import { useNasaAtlas } from "./nasa-context";

function CircularRing({
  label,
  value,
  pct,
  color,
  icon,
}: {
  label: string;
  value: string;
  pct: number | null;
  color: string;
  icon: React.ReactNode;
}) {
  const r = 22;
  const circ = 2 * Math.PI * r;
  const clamped = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  const offset = circ * (1 - clamped / 100);

  return (
    <div className="atlas-soft-panel flex items-center gap-3 p-3">
      <div className="relative h-14 w-14 shrink-0">
        <svg viewBox="0 0 56 56" className="h-full w-full -rotate-90">
          <circle cx="28" cy="28" r={r} fill="none" stroke="#DCE3EB" strokeWidth="5" />
          {pct !== null && (
            <circle
              cx="28"
              cy="28"
              r={r}
              fill="none"
              stroke={color}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={offset}
              className="transition-[stroke-dashoffset] duration-500"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex items-center justify-center text-atlas-primary">
          {icon}
        </div>
      </div>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-medium text-atlas-muted">{label}</p>
        <p className="tabular-mono text-sm font-bold text-atlas-text">{value}</p>
      </div>
    </div>
  );
}

export function NasaMicroscopeView() {
  const {
    scenes,
    selectedSceneId,
    selectedScene,
    selectScene,
    activeLayer,
    setActiveLayer,
    area,
    selectedPixel,
    setSelectedPixel,
    tileMetadata,
    loadingTileMetadata,
  } = useNasaAtlas();

  const [lonInput, setLonInput] = useState(
    selectedPixel ? selectedPixel.lon.toFixed(5) : "",
  );
  const [latInput, setLatInput] = useState(
    selectedPixel ? selectedPixel.lat.toFixed(5) : "",
  );
  const [pixelData, setPixelData] = useState<PixelResponse | null>(null);
  const [loadingPixel, setLoadingPixel] = useState(false);
  const [pixelError, setPixelError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(0);
  const reqSeqRef = useRef(0);

  const [aiData, setAiData] = useState<AiRecommendationData | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);

  const inspectSpot = useCallback(
    (lon: number, lat: number) => {
      if (!selectedSceneId || !selectedScene?.is_prepared) return;
      const seq = ++reqSeqRef.current;
      setSelectedPixel({ lon, lat });
      setLonInput(lon.toFixed(5));
      setLatInput(lat.toFixed(5));
      setLoadingPixel(true);
      setPixelError(null);
      setRequestId(seq);

      void queryPixel({
        scene_id: selectedSceneId,
        lon,
        lat,
        include_history: true,
      })
        .then((res) => {
          if (reqSeqRef.current !== seq) return;
          setPixelData(res);
          setLoadingPixel(false);
          setLoadingAi(true);
          const healthScore =
            res.severity.score !== null
              ? Math.max(0, Math.min(100, Math.round(100 - res.severity.score)))
              : null;
          void fetch("/api/ai/recommend", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              scene_id: res.scene_id,
              sensor: res.sensor,
              acquired_at: res.acquired_at,
              lon: res.lon,
              lat: res.lat,
              analysis_status: res.analysis_status,
              rejection_reasons: res.rejection_reasons,
              health_score: healthScore,
              stress_score: res.severity.score,
              severity_category: res.severity.category,
              ndvi: res.indices.ndvi,
              ndre: res.indices.ndre,
              ndmi: res.indices.ndmi,
              sam_angle: res.indices.sam_angle,
              contributing_factors: res.severity.contributing_factors,
            }),
          })
            .then(async (r) => {
              if (r.ok && reqSeqRef.current === seq) {
                setAiData((await r.json()) as AiRecommendationData);
              }
            })
            .catch(() => {})
            .finally(() => {
              if (reqSeqRef.current === seq) setLoadingAi(false);
            });
        })
        .catch((err) => {
          if (reqSeqRef.current !== seq) return;
          setPixelError(
            err instanceof Error ? err.message : "Could not inspect EMIT pixel.",
          );
          setLoadingPixel(false);
        });
    },
    [selectedSceneId, selectedScene?.is_prepared, setSelectedPixel],
  );

  useEffect(() => {
    if (selectedPixel && selectedSceneId && selectedScene?.is_prepared && !pixelData && !loadingPixel) {
      inspectSpot(selectedPixel.lon, selectedPixel.lat);
    }
  }, [selectedPixel, selectedSceneId, selectedScene?.is_prepared, pixelData, loadingPixel, inspectSpot]);

  const handleClear = () => {
    setSelectedPixel(null);
    setPixelData(null);
    setAiData(null);
    setPixelError(null);
    setLonInput("");
    setLatInput("");
  };

  const handleCoordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const lon = Number(lonInput);
    const lat = Number(latInput);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    inspectSpot(lon, lat);
  };

  const isExpanded = Boolean(selectedPixel && selectedScene?.is_prepared);
  const stressScore = pixelData?.severity.score ?? null;
  const healthScore =
    stressScore !== null ? Math.max(0, Math.min(100, Math.round(100 - stressScore))) : null;
  const sevColor =
    pixelData?.severity.category
      ? SEVERITY_COLORS[pixelData.severity.category] ?? "#9BA8B7"
      : "#9BA8B7";

  return (
    <div className="atlas-enter space-y-4">
      <section className="atlas-card flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-2">
            <span className="font-medium text-atlas-muted">EMIT Granule</span>
            <select
              value={selectedSceneId ?? ""}
              onChange={(e) => {
                selectScene(e.target.value || null);
                setPixelData(null);
              }}
              className="h-9 rounded-full border border-atlas-border bg-white px-3 text-xs font-medium text-atlas-text"
            >
              <option value="">Choose prepared EMIT granule</option>
              {scenes
                .filter((s) => s.is_prepared)
                .map((s) => (
                  <option key={s.scene_id} value={s.scene_id}>
                    {s.acquired_at.slice(0, 10)} · {s.source_item_id.slice(0, 26)}
                  </option>
                ))}
            </select>
          </label>
          {pixelData && (
            <span className="tabular-mono rounded-full bg-atlas-skySoft px-2.5 py-1 text-[11px] font-semibold text-atlas-primary">
              {pixelData.timing_ms.toFixed(1)} ms · {pixelData.samples.length} bands
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isExpanded && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-atlas-border bg-atlas-skyTint px-3 text-xs font-medium text-atlas-primary hover:bg-atlas-skySoft"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear &amp; Select Area</span>
            </button>
          )}
          <Link
            href="/nasa/explorer"
            className="text-xs font-medium text-atlas-primary hover:underline"
          >
            Download EMIT →
          </Link>
        </div>
      </section>

      {!selectedScene?.is_prepared && (
        <StatusBanner
          tone="accent"
          title="No prepared NASA EMIT granule selected"
          detail="Go to NASA Data Explorer to download & prepare a 285-band EMIT NetCDF granule first."
        />
      )}

      {!isExpanded ? (
        <section className="atlas-card space-y-3 p-4">
          <form
            onSubmit={handleCoordSubmit}
            className="atlas-soft-panel flex flex-wrap items-end gap-2.5 p-3 text-xs"
          >
            <label className="w-36 space-y-1">
              <span className="pl-1 text-[10px] text-atlas-muted">Longitude</span>
              <input
                value={lonInput}
                onChange={(e) => setLonInput(e.target.value)}
                placeholder="78.90000"
                className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3"
              />
            </label>
            <label className="w-36 space-y-1">
              <span className="pl-1 text-[10px] text-atlas-muted">Latitude</span>
              <input
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                placeholder="21.00000"
                className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3"
              />
            </label>
            <button
              type="submit"
              disabled={!selectedScene?.is_prepared}
              className="h-9 rounded-full bg-atlas-primary px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              Inspect 285-Band Spot
            </button>
          </form>

          <AtlasMap
            sceneId={selectedScene?.is_prepared ? selectedSceneId : null}
            tileMetadata={tileMetadata}
            layer={activeLayer}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={area.bbox}
            selectedPixel={selectedPixel}
            loadingOverlay={loadingTileMetadata}
            onPixelClick={(lon, lat) => inspectSpot(lon, lat)}
            heightClass="h-[520px]"
            ariaLabel="NASA EMIT hyperspectral microscope map"
          />
          <MapLegend layer={activeLayer} metadata={tileMetadata} />
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-4 lg:self-start">
            <div className="atlas-card space-y-2.5 p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-atlas-text">EMIT Spot Map</span>
                <div className="flex gap-1">
                  {(["stress", "rgb", "ndvi"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setActiveLayer(l)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        activeLayer === l ? "bg-atlas-primary text-white" : "bg-atlas-skySoft text-atlas-muted"
                      }`}
                    >
                      {l === "stress" ? "Health" : l === "rgb" ? "Photo" : "Green"}
                    </button>
                  ))}
                </div>
              </div>
              <AtlasMap
                sceneId={selectedSceneId}
                tileMetadata={tileMetadata}
                layer={activeLayer}
                footprintGeojson={selectedScene?.footprint_geojson ?? null}
                selectedPixel={selectedPixel}
                compact
                hideFooter
                onPixelClick={(lon, lat) => inspectSpot(lon, lat)}
                heightClass="h-[300px]"
                ariaLabel="Locked NASA EMIT preview map"
              />
              {selectedPixel && (
                <p className="tabular-mono text-center text-[11px] text-atlas-muted">
                  {selectedPixel.lat.toFixed(5)}°N, {selectedPixel.lon.toFixed(5)}°E
                </p>
              )}
              <MapLegend layer={activeLayer} metadata={tileMetadata} />
            </div>
          </div>

          <div className="space-y-4 lg:col-span-8">
            {pixelError && (
              <StatusBanner title="Could not read pixel" detail={pixelError} />
            )}

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div className="atlas-card flex flex-col justify-between gap-2 p-4 xl:col-span-4">
                <p className="text-xs font-semibold text-atlas-text">
                  Common Crop Health Score
                </p>
                {healthScore !== null ? (
                  <div className="space-y-1">
                    <p className="tabular-mono font-heading text-3xl font-bold" style={{ color: sevColor }}>
                      {healthScore} <span className="text-sm text-atlas-muted">/ 100</span>
                    </p>
                    <p className="text-xs font-medium text-atlas-text">
                      {severityLabel(pixelData?.severity.category ?? null)}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1 text-xs text-atlas-muted">
                    <p className="font-semibold text-atlas-text">Not Scored</p>
                    {pixelData?.rejection_reasons.map((r) => (
                      <p key={r}>{formatExclusionLabel(r)}</p>
                    ))}
                  </div>
                )}
              </div>

              <div className="atlas-card p-3 xl:col-span-8">
                <SpectralPlot
                  sensor="emit"
                  samples={pixelData?.samples ?? []}
                  reference={pixelData?.reference ?? null}
                  requestId={requestId}
                  compact
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <CircularRing
                label="Crop Greenness"
                value={formatMetric(pixelData?.indices.ndvi, 2)}
                pct={pixelData?.indices.ndvi != null ? Math.max(0, Math.min(100, pixelData.indices.ndvi * 100)) : null}
                color="#2E7D32"
                icon={<Sprout className="h-4 w-4" />}
              />
              <CircularRing
                label="Leaf Health"
                value={formatMetric(pixelData?.indices.ndre, 2)}
                pct={pixelData?.indices.ndre != null ? Math.max(0, Math.min(100, pixelData.indices.ndre * 100)) : null}
                color="#2457D6"
                icon={<Leaf className="h-4 w-4" />}
              />
              <CircularRing
                label="Crop Moisture"
                value={formatMetric(pixelData?.indices.ndmi, 2)}
                pct={pixelData?.indices.ndmi != null ? Math.max(0, Math.min(100, (pixelData.indices.ndmi + 0.2) * 100)) : null}
                color="#0284C7"
                icon={<Droplets className="h-4 w-4" />}
              />
              <CircularRing
                label="Spectral Match"
                value={formatMetric(pixelData?.indices.sam_angle, 2)}
                pct={pixelData?.indices.sam_angle != null ? Math.max(0, Math.min(100, (1 - pixelData.indices.sam_angle / 0.6) * 100)) : null}
                color="#6366F1"
                icon={<Target className="h-4 w-4" />}
              />
            </div>

            <AiRecommendationCard loading={loadingAi} data={aiData} error={null} />

            {pixelData && (
              <details open className="atlas-card p-4 text-xs">
                <summary className="cursor-pointer font-heading text-sm font-semibold text-atlas-text">
                  All Technical Scores (NASA EMIT 285-Band)
                </summary>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="atlas-soft-panel p-2.5">
                    <p className="text-[10px] text-atlas-muted">NDVI</p>
                    <p className="tabular-mono font-semibold">{formatMetric(pixelData.indices.ndvi, 4)}</p>
                  </div>
                  <div className="atlas-soft-panel p-2.5">
                    <p className="text-[10px] text-atlas-muted">NDRE</p>
                    <p className="tabular-mono font-semibold">{formatMetric(pixelData.indices.ndre, 4)}</p>
                  </div>
                  <div className="atlas-soft-panel p-2.5">
                    <p className="text-[10px] text-atlas-muted">NDMI</p>
                    <p className="tabular-mono font-semibold">{formatMetric(pixelData.indices.ndmi, 4)}</p>
                  </div>
                  <div className="atlas-soft-panel p-2.5">
                    <p className="text-[10px] text-atlas-muted">Red-Edge Slope</p>
                    <p className="tabular-mono font-semibold">{formatMetric(pixelData.indices.red_edge_slope, 5)}</p>
                  </div>
                </div>
              </details>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
