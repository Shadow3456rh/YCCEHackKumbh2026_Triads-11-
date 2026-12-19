"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Droplets, Leaf, RotateCcw, Sprout, Target, Zap } from "lucide-react";
import { SpectralPlot } from "@/components/charts/SpectralPlot";
import {
  AiRecommendationCard,
  type AiRecommendationData,
} from "@/components/feedback/AiRecommendationCard";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { WeatherIntelligenceCard } from "@/components/feedback/WeatherIntelligenceCard";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import { ApiError } from "@/lib/api/client";
import { queryPixel } from "@/lib/api/runtime";
import {
  fetchWeatherContext,
  type WeatherContextResponse,
} from "@/lib/api/weather";
import type { PixelResponse } from "@/lib/api/types";
import {
  formatIndicatorPlain,
  formatMetric,
  formatSceneOptionLabel,
  formatSensorName,
  SEVERITY_COLORS,
  severityLabel,
  sortScenesForUi,
  TILE_LAYERS,
} from "@/lib/formatters";
import { formatCoordinates, type SelectedLocationInfo } from "@/lib/geo/location";
import {
  computeTimingStats,
  recordPixelTiming,
  type PixelTimingRecord,
} from "@/lib/performance/pixel-timing";
import {
  formatExclusionLabel,
  interpretIndex,
  interpretSeverity,
} from "@/lib/science/plain-language";
import { useAtlas } from "@/lib/state/atlas-context";

function CircularMetricRing({
  pct,
  size = 56,
  stroke = 5,
  unavailable = false,
  centerText,
}: {
  pct: number | null;
  size?: number;
  stroke?: number;
  unavailable?: boolean;
  centerText: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = pct !== null ? Math.max(0, Math.min(100, pct)) : 0;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E5EFFF"
          strokeWidth={stroke}
        />
        {!unavailable && pct !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#2457D6"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-700 ease-out"
          />
        )}
      </svg>
      <span className="tabular-mono absolute text-[11px] font-bold text-atlas-text">
        {centerText}
      </span>
    </div>
  );
}

function SpeedArcBadge({
  lastTiming,
  p50Ms,
}: {
  lastTiming: PixelTimingRecord | null;
  p50Ms: number;
}) {
  const ms = lastTiming?.totalClickToCurveMs ?? null;
  const ratio = ms !== null ? Math.max(0, Math.min(1, 1 - ms / 800)) : 0.78;
  const arcLen = Math.PI * 12; // r=12 semicircle
  const offset = arcLen * (1 - ratio);
  const fast = ms !== null ? ms < 500 : true;

  return (
    <div
      data-testid="pixel-timing-readout"
      title={
        lastTiming
          ? `Data ${lastTiming.apiFetchMs.toFixed(1)} ms · Draw ${lastTiming.renderMs.toFixed(1)} ms · Avg ${p50Ms.toFixed(1)} ms (target under 500 ms)`
          : "Tracks how fast crop data loads when you click the map (target under 500 ms)"
      }
      className="inline-flex h-9 items-center gap-2 rounded-full border border-atlas-border bg-white px-3 text-xs shadow-sm"
    >
      <svg width="28" height="18" viewBox="0 0 28 18" aria-hidden="true" className="shrink-0">
        <path
          d="M 2 15 A 12 12 0 0 1 26 15"
          fill="none"
          stroke="#E5EFFF"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M 2 15 A 12 12 0 0 1 26 15"
          fill="none"
          stroke={fast ? "#2457D6" : "#4E607A"}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={arcLen}
          strokeDashoffset={offset}
          className="transition-[stroke-dashoffset] duration-500 ease-out"
        />
      </svg>
      <Zap className="h-3.5 w-3.5 shrink-0 text-atlas-primary" aria-hidden="true" />
      <span className="tabular-mono font-semibold text-atlas-text">
        {ms !== null ? `${ms.toFixed(0)} ms` : "< 500 ms"}
      </span>
      <span className="hidden rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-primary sm:inline">
        {ms !== null ? (fast ? "Fast" : "Slow") : "Ready"}
      </span>
    </div>
  );
}

export function SpectralMicroscopeView() {
  const {
    selectedRegion,
    setCustomRegion,
    selectedSensor,
    scenes,
    selectedSceneId,
    selectedScene,
    selectScene,
    activeLayer,
    setActiveLayer,
    selectedPixel,
    setSelectedPixel,
    tileMetadata,
    loadingTileMetadata,
    tileMetadataError,
  } = useAtlas();

  const [historyExpanded, setHistoryExpanded] = useState(false);

  const [lonInput, setLonInput] = useState<string>(
    selectedPixel ? selectedPixel.lon.toFixed(5) : "",
  );
  const [latInput, setLatInput] = useState<string>(
    selectedPixel ? selectedPixel.lat.toFixed(5) : "",
  );

  const [pixelData, setPixelData] = useState<PixelResponse | null>(null);
  const [loadingPixel, setLoadingPixel] = useState<boolean>(false);
  const [pixelError, setPixelError] = useState<string | null>(null);
  const [lastTiming, setLastTiming] = useState<PixelTimingRecord | null>(null);
  const [timingSummary, setTimingSummary] = useState(() =>
    computeTimingStats([]),
  );

  const [aiData, setAiData] = useState<AiRecommendationData | null>(null);
  const [loadingAi, setLoadingAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [weatherData, setWeatherData] = useState<WeatherContextResponse | null>(null);
  const [loadingWeather, setLoadingWeather] = useState<boolean>(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  const requestCounterRef = useRef<number>(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const pendingClickTsRef = useRef<number | null>(null);
  const pendingMetaRef = useRef<{
    requestId: number;
    sceneId: string;
    lon: number;
    lat: number;
    clickTs: number;
    responseTs: number;
    serverTimingMs: number;
    analysisStatus: string;
  } | null>(null);
  const [renderedRequestId, setRenderedRequestId] = useState<number>(0);

  const isAnalyzedStage = Boolean(selectedPixel && selectedSceneId);

  useEffect(() => {
    if (selectedPixel) {
      setLonInput(selectedPixel.lon.toFixed(5));
      setLatInput(selectedPixel.lat.toFixed(5));
    } else {
      setLonInput("");
      setLatInput("");
    }
  }, [selectedPixel]);

  // Fetch aligned Open-Meteo weather context for the inspected pixel & satellite pass date.
  useEffect(() => {
    if (!selectedPixel || !selectedSceneId) {
      setWeatherData(null);
      setWeatherError(null);
      setLoadingWeather(false);
      return;
    }
    const targetDate = (
      pixelData?.acquired_at ??
      selectedScene?.acquired_at ??
      new Date().toISOString()
    ).slice(0, 10);

    const controller = new AbortController();
    setLoadingWeather(true);
    setWeatherError(null);
    void fetchWeatherContext(
      {
        lat: selectedPixel.lat,
        lon: selectedPixel.lon,
        date: targetDate,
        days: 30,
        sceneId: selectedSceneId,
      },
      controller.signal,
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setWeatherData(res);
          setLoadingWeather(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setWeatherData(null);
          setWeatherError(
            err instanceof Error ? err.message : "Could not load weather history.",
          );
          setLoadingWeather(false);
        }
      });

    return () => controller.abort();
  }, [
    selectedPixel,
    selectedSceneId,
    pixelData?.acquired_at,
    selectedScene?.acquired_at,
  ]);

  const executePixelQuery = useCallback(
    async (sceneId: string, lon: number, lat: number, clickTs: number) => {
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
      }
      const controller = new AbortController();
      activeAbortRef.current = controller;

      const reqId = ++requestCounterRef.current;
      setLoadingPixel(true);
      setPixelError(null);

      try {
        const res = await queryPixel(
          { scene_id: sceneId, lon, lat, include_history: true },
          controller.signal,
        );
        if (controller.signal.aborted || reqId !== requestCounterRef.current) {
          return;
        }
        const responseTs = performance.now();
        pendingMetaRef.current = {
          requestId: reqId,
          sceneId,
          lon,
          lat,
          clickTs,
          responseTs,
          serverTimingMs: res.timing_ms,
          analysisStatus: res.analysis_status,
        };
        setPixelData(res);
        setRenderedRequestId(reqId);
        setLoadingPixel(false);
      } catch (err) {
        if (
          controller.signal.aborted ||
          reqId !== requestCounterRef.current
        ) {
          return;
        }
        setPixelData(null);
        setPixelError(
          err instanceof ApiError
            ? `${err.errorCode ?? "PIXEL_ERROR"}: ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to query pixel spectrum",
        );
        setLoadingPixel(false);
      }
    },
    [],
  );

  // Trigger pixel lookup whenever selectedSceneId or selectedPixel changes.
  useEffect(() => {
    if (!selectedSceneId || !selectedPixel) {
      setPixelData(null);
      setPixelError(null);
      setAiData(null);
      setAiError(null);
      return;
    }
    const clickTs = pendingClickTsRef.current ?? performance.now();
    pendingClickTsRef.current = null;
    void executePixelQuery(
      selectedSceneId,
      selectedPixel.lon,
      selectedPixel.lat,
      clickTs,
    );
    return () => {
      activeAbortRef.current?.abort();
    };
  }, [selectedSceneId, selectedPixel, executePixelQuery]);

  // Debounced, token-efficient Gemini Flash recommendation call after pixel data settles.
  useEffect(() => {
    if (!pixelData) {
      setAiData(null);
      setAiError(null);
      setLoadingAi(false);
      return;
    }

    const controller = new AbortController();
    aiAbortRef.current?.abort();
    aiAbortRef.current = controller;

    const timer = window.setTimeout(async () => {
      setLoadingAi(true);
      setAiError(null);

      const obs = pixelData.temporal_observations ?? [];
      let trendNote: string | null = null;
      if (obs.length >= 2) {
        const first = obs[0];
        const last = obs[obs.length - 1];
        if (first.severity_0_100 !== null && last.severity_0_100 !== null) {
          const diff = last.severity_0_100 - first.severity_0_100;
          trendNote = `${diff >= 0 ? "+" : ""}${diff.toFixed(0)} stress pts across ${obs.length} dates`;
        }
      }

      const rawStress = pixelData.severity.score;
      const healthScore =
        typeof rawStress === "number" && Number.isFinite(rawStress)
          ? Math.max(0, Math.min(100, Math.round(100 - rawStress)))
          : null;

      try {
        const resp = await fetch("/api/ai/recommend", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            scene_id: pixelData.scene_id,
            sensor: pixelData.sensor,
            acquired_at: pixelData.acquired_at,
            lon: pixelData.lon,
            lat: pixelData.lat,
            region_label: selectedRegion?.label ?? null,
            analysis_status: pixelData.analysis_status,
            rejection_reasons: pixelData.rejection_reasons,
            health_score: healthScore,
            stress_score: rawStress,
            severity_category: pixelData.severity.category,
            ndvi: pixelData.indices.ndvi,
            ndre: pixelData.indices.ndre,
            ndmi: pixelData.indices.ndmi,
            sam_angle: pixelData.indices.sam_angle,
            contributing_factors: pixelData.severity.contributing_factors,
            trend_note: trendNote,
          }),
        });
        if (controller.signal.aborted) return;
        if (!resp.ok) {
          setAiError("Summary temporarily unavailable.");
          setLoadingAi(false);
          return;
        }
        const json = (await resp.json()) as AiRecommendationData;
        if (!controller.signal.aborted) {
          setAiData(json);
          setLoadingAi(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setAiError("Could not reach summary service.");
          setLoadingAi(false);
        }
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pixelData, selectedRegion?.label]);

  const handleMapClick = useCallback(
    (lon: number, lat: number, clickTs: number) => {
      pendingClickTsRef.current = clickTs;
      setSelectedPixel({ lon, lat });
    },
    [setSelectedPixel],
  );

  const handleClearSelection = useCallback(() => {
    activeAbortRef.current?.abort();
    aiAbortRef.current?.abort();
    requestCounterRef.current += 1;
    pendingMetaRef.current = null;
    setSelectedPixel(null);
    setPixelData(null);
    setPixelError(null);
    setAiData(null);
    setAiError(null);
    setHistoryExpanded(false);
  }, [setSelectedPixel]);

  const handleManualInspect = (e: React.FormEvent) => {
    e.preventDefault();
    const lon = Number(lonInput);
    const lat = Number(latInput);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      setPixelError("Enter valid numeric Longitude and Latitude values.");
      return;
    }
    pendingClickTsRef.current = performance.now();
    setSelectedPixel({ lon, lat });
  };

  const handlePlotRenderComplete = useCallback(
    (reqId: number, paintTs: number) => {
      const meta = pendingMetaRef.current;
      if (!meta || meta.requestId !== reqId) return;
      pendingMetaRef.current = null;
      const recorded = recordPixelTiming({
        requestId: meta.requestId,
        sceneId: meta.sceneId,
        lon: meta.lon,
        lat: meta.lat,
        clickTs: meta.clickTs,
        responseTs: meta.responseTs,
        paintTs,
        apiFetchMs: Number((meta.responseTs - meta.clickTs).toFixed(2)),
        serverTimingMs: Number(meta.serverTimingMs.toFixed(2)),
        renderMs: Number((paintTs - meta.responseTs).toFixed(2)),
        totalClickToCurveMs: Number((paintTs - meta.clickTs).toFixed(2)),
        analysisStatus: meta.analysisStatus,
      });
      setLastTiming(recorded);
      setTimingSummary(computeTimingStats());
    },
    [],
  );

  const handleLocationSelect = useCallback(
    (loc: SelectedLocationInfo) => {
      setCustomRegion({
        id: "custom-location-aoi",
        label: loc.label,
        stateName: loc.stateName,
        bboxLabel: `${formatCoordinates(loc.bbox[0], loc.bbox[1], 2)} – ${formatCoordinates(loc.bbox[2], loc.bbox[3], 2)}`,
        bbox: loc.bbox,
      });
      if (tileMetadata) {
        const [minX, minY, maxX, maxY] = tileMetadata.bbox_wgs84;
        if (
          loc.lon >= minX &&
          loc.lon <= maxX &&
          loc.lat >= minY &&
          loc.lat <= maxY
        ) {
          pendingClickTsRef.current = performance.now();
          setSelectedPixel({ lon: loc.lon, lat: loc.lat });
        }
      }
    },
    [setCustomRegion, tileMetadata, setSelectedPixel],
  );

  const sortedScenes = sortScenesForUi(scenes);
  const filteredScenes = sortedScenes.filter(
    (s) => s.sensor === selectedSensor,
  );

  const severityScore = pixelData?.severity.score ?? null;
  const severityCategory = pixelData?.severity.category ?? null;
  const severityBadgeColor =
    severityCategory && SEVERITY_COLORS[severityCategory]
      ? SEVERITY_COLORS[severityCategory]
      : "#9BA8B7";
  const severitySummary = interpretSeverity(
    severityScore,
    severityCategory,
    pixelData?.analysis_status,
    pixelData?.rejection_reasons ?? [],
  );

  return (
    <div key={selectedSensor} className="atlas-enter space-y-4">
      {/* Shared Top Control Bar: Active Satellite Badge + Satellite Image + Layer Pills + Speed + Clear */}
      <section
        aria-label="Satellite image selection controls"
        className="atlas-card flex flex-wrap items-center justify-between gap-2.5 bg-[linear-gradient(135deg,#FFFFFF_0%,#F2F7FF_100%)] px-4 py-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-9 items-center rounded-full bg-atlas-skySoft px-3.5 text-xs font-semibold text-atlas-primary">
            {formatSensorName(selectedSensor)}
          </span>

          <label htmlFor="microscope-scene-select" className="sr-only">
            Satellite Image
          </label>
          <select
            id="microscope-scene-select"
            value={selectedSceneId ?? ""}
            onChange={(e) => selectScene(e.target.value || null)}
            className="h-9 max-w-[300px] rounded-full border border-atlas-border bg-white px-4 text-xs font-medium text-atlas-text shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
          >
            <option value="">Select a ready image</option>
            {filteredScenes.map((scene) => (
              <option key={scene.scene_id} value={scene.scene_id}>
                {formatSceneOptionLabel(scene)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Microscope map layer"
            className="inline-flex rounded-full border border-atlas-border bg-atlas-skySoft p-1 text-xs"
          >
            {TILE_LAYERS.map((layer) => {
              const active = activeLayer === layer.id;
              return (
                <button
                  key={layer.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveLayer(layer.id)}
                  className={`rounded-full px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                    active
                      ? "bg-atlas-primary text-white shadow-sm"
                      : "text-atlas-muted hover:text-atlas-text"
                  }`}
                >
                  {layer.label}
                </button>
              );
            })}
          </div>

          {isAnalyzedStage && (
            <SpeedArcBadge
              lastTiming={lastTiming}
              p50Ms={timingSummary.p50Ms}
            />
          )}

          {isAnalyzedStage && (
            <button
              type="button"
              onClick={handleClearSelection}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-atlas-primary/40 bg-white px-3.5 text-xs font-semibold text-atlas-primary shadow-sm transition-all hover:bg-atlas-primary hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear &amp; Select Area</span>
            </button>
          )}
        </div>
      </section>

      {tileMetadataError && selectedSceneId && (
        <StatusBanner
          title="Image not ready"
          detail={tileMetadataError}
          action={<SceneRecoveryActions />}
        />
      )}

      {/* Animated Stage Container: Full-width map (Stage 1) -> Locked corner map + scrollable right details pane (Stage 2) */}
      <div
        className={`flex flex-col gap-4 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isAnalyzedStage
            ? "lg:h-[calc(100vh-10.5rem)] lg:flex-row lg:items-stretch lg:overflow-hidden"
            : ""
        }`}
      >
        {/* Map Card: Full width in Stage 1 (Lon/Lat above map), snug locked preview on left in Stage 2 */}
        <section
          aria-label="Interactive pixel selection map"
          className={`atlas-card transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isAnalyzedStage
              ? "flex w-full shrink-0 flex-col gap-2.5 p-3.5 lg:max-h-full lg:w-[350px] lg:self-start lg:overflow-y-auto xl:w-[380px]"
              : "w-full space-y-3 p-4"
          }`}
        >
          {isAnalyzedStage && pixelData && (
            <div className="flex shrink-0 items-center justify-between gap-2 px-1 text-[11px]">
              <span className="tabular-mono font-semibold text-atlas-text">
                {pixelData.lon.toFixed(4)}°E, {pixelData.lat.toFixed(4)}°N
              </span>
              <span className="rounded-full bg-atlas-skySoft px-2.5 py-0.5 font-medium text-atlas-primary">
                {formatSensorName(pixelData.sensor)} ·{" "}
                {pixelData.acquired_at.slice(0, 10)}
              </span>
            </div>
          )}

          {/* Stage 1: Longitude / Latitude ABOVE the big map preview */}
          {!isAnalyzedStage && (
            <form
              onSubmit={handleManualInspect}
              className="atlas-soft-panel flex shrink-0 flex-wrap items-end gap-2.5 p-3 text-xs"
            >
              <label className="min-w-[120px] flex-1 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">
                  Longitude
                </span>
                <input
                  type="text"
                  aria-label="Pixel longitude"
                  placeholder="e.g. 78.90"
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3 text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                />
              </label>
              <label className="min-w-[120px] flex-1 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">
                  Latitude
                </span>
                <input
                  type="text"
                  aria-label="Pixel latitude"
                  placeholder="e.g. 21.00"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3 text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={!selectedSceneId}
                  className="h-9 rounded-full bg-atlas-primary px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-atlas-primary/90 disabled:opacity-50"
                >
                  Inspect Pixel
                </button>
                {tileMetadata && (
                  <button
                    type="button"
                    onClick={() => {
                      const [minX, minY, maxX, maxY] = tileMetadata.bbox_wgs84;
                      const cLon = Number(((minX + maxX) / 2).toFixed(5));
                      const cLat = Number(((minY + maxY) / 2).toFixed(5));
                      pendingClickTsRef.current = performance.now();
                      setSelectedPixel({ lon: cLon, lat: cLat });
                    }}
                    className="h-9 rounded-full border border-atlas-border bg-white px-3.5 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary"
                  >
                    Center Pixel
                  </button>
                )}
              </div>
            </form>
          )}

          <div className={isAnalyzedStage ? "shrink-0" : ""}>
            <AtlasMap
              sceneId={selectedSceneId}
              tileMetadata={tileMetadata}
              layer={activeLayer}
              footprintGeojson={selectedScene?.footprint_geojson ?? null}
              aoiBbox={selectedRegion?.bbox ?? null}
              selectedPixel={selectedPixel}
              loadingOverlay={loadingTileMetadata}
              onPixelClick={handleMapClick}
              onLocationSelect={handleLocationSelect}
              compact={isAnalyzedStage}
              heightClass={
                isAnalyzedStage
                  ? "h-[300px] sm:h-[340px] lg:h-[calc(100vh-26rem)] lg:min-h-[260px] lg:max-h-[430px] transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  : "h-[520px] sm:h-[590px] lg:h-[630px] transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
              }
              ariaLabel="Spectral Microscope interactive satellite map"
            />
          </div>

          {/* Stage 2: Compact Longitude / Latitude BELOW the small map preview */}
          {isAnalyzedStage && (
            <form
              onSubmit={handleManualInspect}
              className="atlas-soft-panel flex shrink-0 flex-wrap items-end gap-2 p-2.5 text-xs"
            >
              <label className="min-w-[96px] flex-1 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">
                  Longitude
                </span>
                <input
                  type="text"
                  aria-label="Pixel longitude"
                  placeholder="e.g. 78.90"
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  className="tabular-mono block h-8 w-full rounded-full border border-atlas-border bg-white px-3 text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                />
              </label>
              <label className="min-w-[96px] flex-1 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">
                  Latitude
                </span>
                <input
                  type="text"
                  aria-label="Pixel latitude"
                  placeholder="e.g. 21.00"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="tabular-mono block h-8 w-full rounded-full border border-atlas-border bg-white px-3 text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                />
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="submit"
                  disabled={!selectedSceneId}
                  className="h-8 rounded-full bg-atlas-primary px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-atlas-primary/90 disabled:opacity-50"
                >
                  Inspect Pixel
                </button>
                {tileMetadata && (
                  <button
                    type="button"
                    onClick={() => {
                      const [minX, minY, maxX, maxY] = tileMetadata.bbox_wgs84;
                      const cLon = Number(((minX + maxX) / 2).toFixed(5));
                      const cLat = Number(((minY + maxY) / 2).toFixed(5));
                      pendingClickTsRef.current = performance.now();
                      setSelectedPixel({ lon: cLon, lat: cLat });
                    }}
                    className="h-8 rounded-full border border-atlas-border bg-white px-3 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary"
                  >
                    Center Pixel
                  </button>
                )}
              </div>
            </form>
          )}

          {isAnalyzedStage && (
            <div className="shrink-0">
              <MapLegend layer={activeLayer} metadata={tileMetadata} />
            </div>
          )}

          {!isAnalyzedStage && (
            <p className="px-1 text-center text-xs text-atlas-muted">
              {selectedSceneId
                ? "Click any spot on the map or enter Longitude & Latitude above to inspect crop health."
                : "Choose a ready satellite image above, then click any field spot on the map."}
            </p>
          )}
        </section>

        {/* Stage 2: Scrollable Right Details Pane beside the locked map preview */}
        {isAnalyzedStage && (
          <div className="atlas-enter min-w-0 flex-1 space-y-3.5 pb-4 lg:h-full lg:overflow-y-auto lg:pr-1.5">
            {loadingPixel && (
              <StatusBanner
                tone="accent"
                loading
                estimatedSeconds={0.5}
                title="Loading spot"
                detail="Reading local satellite data."
              />
            )}

            {pixelError && (
              <StatusBanner
                title="Could not check spot"
                detail={pixelError}
                action={<SceneRecoveryActions />}
              />
            )}

            {pixelData && pixelData.analysis_status !== "ok" && (
              <StatusBanner
                tone="neutral"
                title={`Pixel ${pixelData.analysis_status.replaceAll("_", " ")}`}
                detail={
                  pixelData.rejection_reasons.length > 0
                    ? `Skipped: ${pixelData.rejection_reasons.map(formatExclusionLabel).join(", ")}. Raw light curve shown below.`
                    : "Outside image area or skipped surface."
                }
                action={
                  (pixelData.rejection_reasons.length > 0 ||
                    pixelData.quality_label) && (
                    <details className="text-[11px] text-atlas-muted">
                      <summary className="cursor-pointer font-medium text-atlas-primary">
                        Technical details
                      </summary>
                      <p className="tabular-mono mt-1">
                        {pixelData.rejection_reasons.join(", ")}
                        {pixelData.quality_label
                          ? ` · ${pixelData.quality_label}`
                          : ""}
                      </p>
                    </details>
                  )
                }
              />
            )}

            {/* Top Side-by-Side Compact Row: Common Crop Health Score + Plant Light Curve */}
            <div className="grid grid-cols-1 items-stretch gap-3.5 md:grid-cols-2">
              <section
                aria-label="Common crop health score"
                className="atlas-card flex flex-col justify-between gap-2.5 bg-[linear-gradient(135deg,#FFFFFF_0%,#F0F6FF_100%)] p-4 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-atlas-primary">
                      Common Crop Health Score
                    </p>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <span className="font-heading text-2xl font-bold tracking-tight text-atlas-text tabular-mono">
                        {severitySummary.clampedPct !== null
                          ? `${Math.round(100 - severitySummary.clampedPct)} / 100`
                          : "—"}
                      </span>
                      <span className="text-xs font-semibold text-atlas-text">
                        {severitySummary.headline}
                      </span>
                    </div>
                    {severitySummary.clampedPct !== null && (
                      <p className="tabular-mono text-[10px] text-atlas-muted">
                        Stress Score: {severitySummary.scoreDisplay}
                      </p>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-atlas-text shadow-sm">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: severityBadgeColor }}
                    />
                    {severityLabel(severityCategory)}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-white">
                    <div className="flex h-full w-full opacity-90">
                      <div className="h-full w-[25%]" style={{ backgroundColor: "#2E7D32" }} />
                      <div className="h-full w-[20%]" style={{ backgroundColor: "#D6A600" }} />
                      <div className="h-full w-[25%]" style={{ backgroundColor: "#DD751E" }} />
                      <div className="h-full w-[30%]" style={{ backgroundColor: "#B83232" }} />
                    </div>
                    {severitySummary.clampedPct !== null && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 h-full w-2 -translate-x-1/2 rounded-full border-2 border-white bg-atlas-text shadow"
                        style={{ left: `${severitySummary.clampedPct}%` }}
                      />
                    )}
                  </div>
                  <div className="flex justify-between text-[9px] text-atlas-muted tabular-mono">
                    <span>0 Healthy</span>
                    <span>25 Mild</span>
                    <span>45 Mod</span>
                    <span>70 High</span>
                    <span>100</span>
                  </div>
                </div>

                <div className="space-y-1 rounded-2xl bg-white/85 px-3 py-2 text-[11px] leading-snug">
                  <p className="text-atlas-text">
                    <strong className="font-semibold">Status:</strong>{" "}
                    {severitySummary.plainExplanation}
                  </p>
                  <p className="text-atlas-muted">
                    <strong className="font-semibold text-atlas-text">Next:</strong>{" "}
                    {severitySummary.fieldAction}
                  </p>
                </div>

                {pixelData && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-atlas-muted">
                    {pixelData.severity.contributing_factors.length > 0 && (
                      <span className="truncate">
                        {pixelData.severity.contributing_factors
                          .map(formatIndicatorPlain)
                          .join(" · ")}
                      </span>
                    )}
                    <span className="rounded-full bg-white px-2 py-0.5 font-medium text-atlas-text">
                      {pixelData.quality_label ?? "Clear crop"}
                    </span>
                  </div>
                )}
              </section>

              <section className="atlas-card flex flex-col justify-center p-3">
                <SpectralPlot
                  sensor={pixelData?.sensor ?? selectedScene?.sensor ?? null}
                  samples={pixelData?.samples ?? []}
                  reference={pixelData?.reference ?? null}
                  requestId={renderedRequestId}
                  compact
                  onRenderComplete={handlePlotRenderComplete}
                />
              </section>
            </div>

            {/* Four Compact Metric Cards with minimal icons & circular progress rings */}
            <section
              aria-label="Crop indicator metrics"
              className="grid grid-cols-2 gap-3 xl:grid-cols-4"
            >
              {(
                [
                  {
                    key: "ndvi",
                    abbr: "NDVI",
                    icon: Sprout,
                    tooltip: "Normalized Difference Vegetation Index (NDVI)",
                    value: pixelData?.indices.ndvi,
                  },
                  {
                    key: "ndre",
                    abbr: "NDRE",
                    icon: Leaf,
                    tooltip: "Normalized Difference Red Edge (NDRE)",
                    value: pixelData?.indices.ndre,
                  },
                  {
                    key: "ndmi",
                    abbr: "NDMI",
                    icon: Droplets,
                    tooltip: "Normalized Difference Moisture Index (NDMI)",
                    value: pixelData?.indices.ndmi,
                  },
                  {
                    key: "sam_angle",
                    abbr: "SAM (rad)",
                    icon: Target,
                    tooltip: "Spectral Angle Mapper (SAM) distance in radians",
                    value: pixelData?.indices.sam_angle,
                  },
                ] as const
              ).map((item) => {
                const interp = interpretIndex(item.key, item.value);
                const Icon = item.icon;
                const landsatNoRedEdge =
                  item.key === "ndre" &&
                  (pixelData?.sensor ?? selectedScene?.sensor) === "landsat" &&
                  item.value === null;
                return (
                  <div
                    key={item.key}
                    title={item.tooltip}
                    className="atlas-card flex items-center gap-3 bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-3.5 text-xs"
                  >
                    <CircularMetricRing
                      pct={interp.fillPct}
                      unavailable={landsatNoRedEdge}
                      centerText={
                        interp.fillPct !== null ? `${interp.fillPct}%` : "—"
                      }
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <Icon
                          className="h-3.5 w-3.5 shrink-0 text-atlas-primary"
                          aria-hidden="true"
                        />
                        <p className="truncate text-[11px] font-semibold text-atlas-text">
                          {interp.plainTitle}
                        </p>
                      </div>
                      <p className="tabular-mono text-base font-bold leading-none text-atlas-text">
                        {formatMetric(item.value, 4)}
                      </p>
                      <span className="inline-block rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-primary">
                        {landsatNoRedEdge ? "No Red-Edge" : interp.statusText}
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>

            {/* AI-Assisted Simple Field Advice */}
            <AiRecommendationCard
              loading={loadingAi}
              data={aiData}
              error={aiError}
            />

            {/* All Technical Scores (shown by default) with Formula tucked away */}
            <section
              aria-label="All technical scores"
              className="atlas-card space-y-2.5 px-4 py-3.5 text-xs text-atlas-muted"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-heading text-sm font-semibold text-atlas-text">
                  All Technical Scores
                </h2>
                <span className="tabular-mono text-[10px] text-atlas-muted">
                  {pixelData?.analysis_resolution
                    ? `${pixelData.analysis_resolution} m grid`
                    : ""}
                  {pixelData?.crs ? ` · ${pixelData.crs}` : ""}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2 tabular-mono sm:grid-cols-4">
                {[
                  ["NDVI", formatMetric(pixelData?.indices.ndvi, 4)],
                  ["NDRE", formatMetric(pixelData?.indices.ndre, 4)],
                  ["NDMI", formatMetric(pixelData?.indices.ndmi, 4)],
                  ["SAM (rad)", formatMetric(pixelData?.indices.sam_angle, 4)],
                  ["CI Red-Edge", formatMetric(pixelData?.indices.ci_red_edge, 4)],
                  ["BSI (Soil)", formatMetric(pixelData?.indices.bsi, 4)],
                  ["Red-Edge Slope", formatMetric(pixelData?.indices.red_edge_slope, 5)],
                  ["Stress (0–100)", severitySummary.scoreDisplay],
                ].map(([label, val]) => (
                  <div key={label} className="atlas-soft-panel px-2.5 py-1.5">
                    <dt className="text-[10px] text-atlas-muted">{label}</dt>
                    <dd className="mt-0.5 font-semibold text-atlas-text">{val}</dd>
                  </div>
                ))}
              </dl>

              <details className="pt-0.5 text-[11px]">
                <summary className="cursor-pointer font-medium text-atlas-primary">
                  Show formula
                </summary>
                <div className="mt-1.5 space-y-1">
                  <p className="leading-relaxed">
                    {(pixelData?.sensor ?? selectedScene?.sensor) === "landsat"
                      ? "Landsat weights: NDVI 35.7% · NDMI 35.7% · SAM 28.6% (NDRE unavailable)."
                      : "Weights: NDVI 25% · NDRE 30% · NDMI 25% · SAM 20%."}
                  </p>
                  {pixelData?.severity.uncertainty_note && (
                    <p>{pixelData.severity.uncertainty_note}</p>
                  )}
                </div>
              </details>
            </section>

            {/* Weather Intelligence Overlay aligned to this pixel & observation date */}
            <WeatherIntelligenceCard
              data={weatherData}
              loading={loadingWeather}
              error={weatherError}
              compact
            />

            {/* Change Over Time Table */}
            <section
              aria-label="Change over time timeline"
              className="atlas-card p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="font-heading text-sm font-semibold text-atlas-text">
                    Change Over Time
                  </h2>
                  <span className="tabular-mono rounded-full bg-atlas-skySoft px-2.5 py-0.5 text-[11px] font-medium text-atlas-primary">
                    {pixelData
                      ? `${pixelData.temporal_observations.length} date(s)`
                      : "0"}
                  </span>
                </div>
                {pixelData && pixelData.temporal_observations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHistoryExpanded((v) => !v)}
                    className="text-xs font-medium text-atlas-primary hover:underline"
                  >
                    {historyExpanded || pixelData.temporal_observations.length > 1
                      ? "Hide Table"
                      : "Show Table"}
                  </button>
                )}
              </div>

              {pixelData &&
              pixelData.temporal_observations.length > 0 &&
              (historyExpanded || pixelData.temporal_observations.length > 1) ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-atlas-border text-[11px] uppercase tracking-wider text-atlas-muted">
                        <th className="py-2 pr-3" title="Image acquisition date (UTC)">
                          Date
                        </th>
                        <th className="py-2 pr-3" title="Clear crop check or skip reason">
                          Status
                        </th>
                        <th className="py-2 pr-3" title="NDVI — Crop Greenness">
                          Crop Greenness
                        </th>
                        <th className="py-2 pr-3" title="NDRE — Leaf Health">
                          Leaf Health
                        </th>
                        <th className="py-2 pr-3" title="NDMI — Crop Moisture">
                          Crop Moisture
                        </th>
                        <th className="py-2 pr-3" title="0 to 100 crop stress score">
                          Stress Score
                        </th>
                        <th className="py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pixelData.temporal_observations.map((obs) => {
                        const activeObs = obs.scene_id === selectedSceneId;
                        return (
                          <tr
                            key={obs.scene_id}
                            className={`border-b border-atlas-border/60 ${
                              activeObs ? "bg-atlas-skySoft/60" : ""
                            }`}
                          >
                            <td className="tabular-mono py-2 pr-3 font-medium text-atlas-text">
                              {obs.acquired_at.slice(0, 10)}
                            </td>
                            <td className="py-2 pr-3 text-atlas-muted">
                              {obs.valid_observation
                                ? "Clear"
                                : obs.rejection_reasons
                                    .map(formatExclusionLabel)
                                    .join(", ") || "Skipped"}
                            </td>
                            <td className="tabular-mono py-2 pr-3 text-atlas-text">
                              {formatMetric(obs.ndvi)}
                            </td>
                            <td className="tabular-mono py-2 pr-3 text-atlas-text">
                              {formatMetric(obs.ndre)}
                            </td>
                            <td className="tabular-mono py-2 pr-3 text-atlas-text">
                              {formatMetric(obs.ndmi)}
                            </td>
                            <td className="tabular-mono py-2 pr-3 text-atlas-text">
                              {obs.severity_0_100 !== null
                                ? `${obs.severity_0_100.toFixed(0)} / 100`
                                : "—"}
                            </td>
                            <td className="py-2">
                              <button
                                type="button"
                                onClick={() => selectScene(obs.scene_id)}
                                disabled={activeObs}
                                className="rounded-full border border-atlas-border px-3 py-0.5 text-[11px] font-medium text-atlas-primary hover:bg-atlas-primary/5 disabled:text-atlas-muted"
                              >
                                {activeObs ? "Active" : "Load Date"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-1.5 text-xs text-atlas-muted">
                  {pixelData
                    ? `${pixelData.temporal_observations.length} date recorded — click Show Table to view.`
                    : "Click any spot on the map to see past dates."}
                </p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
