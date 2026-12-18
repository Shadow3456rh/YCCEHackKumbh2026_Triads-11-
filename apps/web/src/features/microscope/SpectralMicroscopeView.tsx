"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { SpectralPlot } from "@/components/charts/SpectralPlot";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import { ApiError } from "@/lib/api/client";
import { queryPixel } from "@/lib/api/runtime";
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
import {
  computeTimingStats,
  recordPixelTiming,
  type PixelTimingRecord,
} from "@/lib/performance/pixel-timing";
import { formatCoordinates, type SelectedLocationInfo } from "@/lib/geo/location";
import {
  formatExclusionLabel,
  interpretIndex,
  interpretSeverity,
} from "@/lib/science/plain-language";
import { useAtlas } from "@/lib/state/atlas-context";

export function SpectralMicroscopeView() {
  const {
    selectedRegion,
    setCustomRegion,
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

  const requestCounterRef = useRef<number>(0);
  const activeAbortRef = useRef<AbortController | null>(null);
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

  useEffect(() => {
    if (selectedPixel) {
      setLonInput(selectedPixel.lon.toFixed(5));
      setLatInput(selectedPixel.lat.toFixed(5));
    }
  }, [selectedPixel]);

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

  const handleMapClick = useCallback(
    (lon: number, lat: number, clickTs: number) => {
      pendingClickTsRef.current = clickTs;
      setSelectedPixel({ lon, lat });
    },
    [setSelectedPixel],
  );

  const handleManualInspect = (e: React.FormEvent) => {
    e.preventDefault();
    const lon = Number(lonInput);
    const lat = Number(latInput);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      setPixelError("Enter valid numeric WGS84 Longitude and Latitude values.");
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
    <div className="space-y-4">
      {/* Main map-first split workspace */}
      <div className="flex flex-col gap-4 xl:flex-row">
        {/* Left map + temporal panel */}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <section
            aria-label="Interactive pixel selection map"
            className="atlas-card space-y-3 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="microscope-scene-select"
                  className="text-xs font-medium text-atlas-muted"
                >
                  Satellite Image
                </label>
                <select
                  id="microscope-scene-select"
                  value={selectedSceneId ?? ""}
                  onChange={(e) => selectScene(e.target.value || null)}
                  className="h-8 max-w-[280px] rounded-md border border-atlas-border bg-atlas-skyTint px-2 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                >
                  <option value="">Select a ready image</option>
                  {sortedScenes.map((scene) => (
                    <option key={scene.scene_id} value={scene.scene_id}>
                      {formatSceneOptionLabel(scene)}
                    </option>
                  ))}
                </select>
              </div>

              <div
                role="group"
                aria-label="Microscope map layer"
                className="inline-flex rounded-lg border border-atlas-border bg-atlas-skySoft p-0.5 text-xs"
              >
                {TILE_LAYERS.map((layer) => {
                  const active = activeLayer === layer.id;
                  return (
                    <button
                      key={layer.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveLayer(layer.id)}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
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
            </div>

            {tileMetadataError && selectedSceneId && (
              <StatusBanner
                title="Image not ready"
                detail={tileMetadataError}
                action={<SceneRecoveryActions />}
              />
            )}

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
              heightClass="h-[480px] lg:h-[560px]"
              ariaLabel="Spectral Microscope interactive satellite map"
            />

            <form
              onSubmit={handleManualInspect}
              className="flex flex-wrap items-end gap-2 rounded-lg border border-atlas-border bg-atlas-bg/60 p-2.5 text-xs"
            >
              <label className="space-y-1">
                <span className="text-[11px] text-atlas-muted">Longitude</span>
                <input
                  type="text"
                  aria-label="Pixel longitude"
                  placeholder="e.g. 78.90"
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  className="tabular-mono block w-28 rounded-md border border-atlas-border bg-atlas-surface px-2 py-1 text-atlas-text"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-atlas-muted">Latitude</span>
                <input
                  type="text"
                  aria-label="Pixel latitude"
                  placeholder="e.g. 21.00"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="tabular-mono block w-28 rounded-md border border-atlas-border bg-atlas-surface px-2 py-1 text-atlas-text"
                />
              </label>
              <button
                type="submit"
                disabled={!selectedSceneId}
                className="rounded-md border border-atlas-primary bg-atlas-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-atlas-primary/90 disabled:opacity-50"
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
                  className="rounded-md border border-atlas-border bg-atlas-surface px-2.5 py-1.5 text-xs font-medium text-atlas-text hover:border-atlas-primary/50"
                >
                  Center Pixel
                </button>
              )}
            </form>

            <MapLegend layer={activeLayer} metadata={tileMetadata} />
          </section>

          {/* Compact collapsible Change Over Time panel below map */}
          <section
            aria-label="Change over time timeline"
            className="atlas-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-heading text-sm font-semibold text-atlas-text">
                  Change Over Time
                </h2>
                <span className="tabular-mono text-xs text-atlas-muted">
                  {pixelData
                    ? `${pixelData.temporal_observations.length} date(s)`
                    : "Click any spot"}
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
                              className="rounded border border-atlas-border px-2 py-0.5 text-[11px] font-medium text-atlas-primary hover:bg-atlas-primary/5 disabled:text-atlas-muted"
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

        {/* Right 380–440 px spectral inspector */}
        <aside
          aria-label="Spectral inspector panel"
          className="atlas-card w-full shrink-0 space-y-3 p-4 xl:w-[420px]"
        >
          <div className="border-b border-atlas-border pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Spot Health Check
              </h2>
              {lastTiming && (
                <span className="tabular-mono rounded border border-atlas-primary/30 bg-atlas-primary/10 px-2 py-0.5 text-[11px] font-medium text-atlas-primary">
                  {lastTiming.totalClickToCurveMs.toFixed(0)} ms
                </span>
              )}
            </div>
            {pixelData ? (
              <p className="tabular-mono mt-1 text-[11px] text-atlas-muted">
                {pixelData.lon.toFixed(4)}°E, {pixelData.lat.toFixed(4)}°N ·{" "}
                {formatSensorName(pixelData.sensor)} · {pixelData.acquired_at.slice(0, 10)}
              </p>
            ) : (
              <p className="mt-1 text-xs text-atlas-muted">
                Click any spot on the map to check crop health.
              </p>
            )}
          </div>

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
                      {pixelData.quality_label ? ` · ${pixelData.quality_label}` : ""}
                    </p>
                  </details>
                )
              }
            />
          )}

          <SpectralPlot
            sensor={pixelData?.sensor ?? selectedScene?.sensor ?? null}
            samples={pixelData?.samples ?? []}
            reference={pixelData?.reference ?? null}
            requestId={renderedRequestId}
            onRenderComplete={handlePlotRenderComplete}
          />

          {/* Prominent Current Crop Health Score & Status Card */}
          <div className="space-y-3 rounded-lg border border-atlas-border bg-atlas-skyTint/70 p-3.5 text-xs shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-atlas-muted">
                  Crop Stress Score
                </p>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="font-heading text-2xl font-bold tracking-tight text-atlas-text tabular-mono">
                    {severitySummary.scoreDisplay}
                  </span>
                  <span className="text-xs font-semibold text-atlas-text">
                    {severitySummary.headline}
                  </span>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-atlas-border bg-atlas-bg px-2.5 py-1 text-[11px] font-semibold text-atlas-text">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: severityBadgeColor }}
                />
                {severityLabel(severityCategory)}
              </span>
            </div>

            {/* 0-100 segmented severity scale with live score pin */}
            <div className="space-y-1">
              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                <div className="flex h-full w-full opacity-85">
                  <div className="h-full w-[25%]" style={{ backgroundColor: "#2E7D32" }} />
                  <div className="h-full w-[20%]" style={{ backgroundColor: "#D6A600" }} />
                  <div className="h-full w-[25%]" style={{ backgroundColor: "#DD751E" }} />
                  <div className="h-full w-[30%]" style={{ backgroundColor: "#B83232" }} />
                </div>
                {severitySummary.clampedPct !== null && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-full w-1.5 -translate-x-1/2 rounded-sm border border-white bg-atlas-text shadow"
                    style={{ left: `${severitySummary.clampedPct}%` }}
                  />
                )}
              </div>
              <div className="flex justify-between text-[10px] text-atlas-muted tabular-mono">
                <span>0 Healthy</span>
                <span>25 Mild</span>
                <span>45 Moderate</span>
                <span>70 High</span>
                <span>100</span>
              </div>
            </div>

            <div className="space-y-1.5 rounded-md border border-atlas-border bg-atlas-bg/60 p-2.5">
              <p className="text-[11px] leading-relaxed text-atlas-text">
                <strong className="font-semibold">What this means:</strong>{" "}
                {severitySummary.plainExplanation}
              </p>
              <p className="text-[11px] leading-relaxed text-atlas-muted">
                <strong className="font-semibold text-atlas-text">Field check:</strong>{" "}
                {severitySummary.fieldAction}
              </p>
            </div>

            {pixelData && (
              <div className="space-y-1 border-t border-atlas-border pt-2">
                {pixelData.severity.contributing_factors.length > 0 && (
                  <p className="text-[11px] text-atlas-muted">
                    Main reasons:{" "}
                    <span className="font-medium text-atlas-text">
                      {pixelData.severity.contributing_factors
                        .map(formatIndicatorPlain)
                        .join(" · ")}
                    </span>
                  </p>
                )}
                <p className="text-[11px] text-atlas-muted">
                  Ground type:{" "}
                  <span className="text-atlas-text">
                    {pixelData.quality_label ?? "Clear crop"}
                  </span>
                </p>
              </div>
            )}
          </div>

          {/* Readable Plant Health Indicator Cards */}
          <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
            {(
              [
                {
                  key: "ndvi",
                  abbr: "NDVI",
                  tooltip: "Normalized Difference Vegetation Index (NDVI)",
                  value: pixelData?.indices.ndvi,
                },
                {
                  key: "ndre",
                  abbr: "NDRE",
                  tooltip: "Normalized Difference Red Edge (NDRE)",
                  value: pixelData?.indices.ndre,
                },
                {
                  key: "ndmi",
                  abbr: "NDMI",
                  tooltip: "Normalized Difference Moisture Index (NDMI)",
                  value: pixelData?.indices.ndmi,
                },
                {
                  key: "sam_angle",
                  abbr: "SAM (rad)",
                  tooltip: "Spectral Angle Mapper (SAM) distance in radians",
                  value: pixelData?.indices.sam_angle,
                },
              ] as const
            ).map((item) => {
              const interp = interpretIndex(item.key, item.value);
              return (
                <div
                  key={item.key}
                  title={item.tooltip}
                  className="flex flex-col justify-between gap-1.5 rounded-lg border border-atlas-border bg-atlas-bg/50 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11px] font-semibold text-atlas-text">
                      {interp.plainTitle}
                    </p>
                    <span className="rounded border border-atlas-border bg-atlas-surface px-1.5 py-0.5 text-[10px] font-medium text-atlas-primary">
                      {interp.statusText}
                    </span>
                  </div>

                  <p className="tabular-mono text-base font-bold text-atlas-text">
                    {formatMetric(item.value, 4)}
                  </p>

                  {interp.fillPct !== null && (
                    <div
                      aria-hidden="true"
                      className="h-1.5 w-full overflow-hidden rounded-full bg-atlas-border/70"
                    >
                      <div
                        className="h-full rounded-full bg-atlas-primary transition-all"
                        style={{ width: `${interp.fillPct}%` }}
                      />
                    </div>
                  )}

                  <p className="text-[10px] leading-snug text-atlas-muted">
                    {interp.meaning}
                  </p>
                </div>
              );
            })}
          </div>

          <details className="rounded-lg border border-atlas-border bg-atlas-skyTint/50 px-3 py-2 text-[11px] text-atlas-muted">
            <summary className="cursor-pointer font-medium text-atlas-primary">
              Scientific details
            </summary>
            <div className="mt-1.5 space-y-1">
              <p>Crop Greenness = NDVI · Leaf Health = NDRE · Crop Moisture = NDMI · Spectral Match = SAM Angle</p>
              {pixelData?.severity.uncertainty_note && (
                <p>{pixelData.severity.uncertainty_note}</p>
              )}
            </div>
          </details>

          {/* Neutral Operational Performance Readout */}
          <div
            data-testid="pixel-timing-readout"
            className="space-y-1.5 rounded-lg border border-atlas-border bg-atlas-surface px-3 py-2.5 text-[11px] text-atlas-muted"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-atlas-text">
                Load Speed
              </span>
              <span className="tabular-mono rounded border border-atlas-border bg-atlas-bg px-1.5 py-0.5 text-[10px] font-medium text-atlas-primary">
                {lastTiming
                  ? lastTiming.totalClickToCurveMs < 500
                    ? "Fast"
                    : "Slow"
                  : "Under 0.5s"}
              </span>
            </div>

            {lastTiming ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="tabular-mono text-sm font-semibold text-atlas-text">
                    {lastTiming.totalClickToCurveMs.toFixed(1)} ms
                  </span>
                  <span className="tabular-mono text-[11px] text-atlas-muted">
                    / 500 ms
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="h-1.5 w-full overflow-hidden rounded-full bg-atlas-bg"
                >
                  <div
                    className="h-full rounded-full bg-atlas-primary"
                    style={{
                      width: `${Math.min(100, (lastTiming.totalClickToCurveMs / 500) * 100).toFixed(1)}%`,
                    }}
                  />
                </div>
                <p className="tabular-mono">
                  Data {lastTiming.apiFetchMs.toFixed(1)} ms · Draw{" "}
                  {lastTiming.renderMs.toFixed(1)} ms · Avg{" "}
                  {timingSummary.p50Ms.toFixed(1)} ms
                </p>
              </>
            ) : (
              <span>
                Measures how quickly the chart updates on map clicks.
              </span>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
