"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Clock,
  Download,
  Minus,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { IntelligenceCard } from "@/components/feedback/IntelligenceCard";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import {
  exportDistrictReport,
  generateDistrictReport,
  type DateToDateDelta,
} from "@/lib/api/reports";
import { postAnalysisIntelligence } from "@/lib/api/runtime";
import type {
  FieldClusterZone,
  SceneIntelligenceResponse,
} from "@/lib/api/types";
import {
  formatSceneAge,
  formatSceneOptionLabel,
  formatSensorName,
  sceneStatusTag,
  SEVERITY_COLORS,
  severityLabel,
  sortScenesForUi,
  TILE_LAYERS,
} from "@/lib/formatters";
import { formatCoordinates, type SelectedLocationInfo } from "@/lib/geo/location";
import { useAtlas } from "@/lib/state/atlas-context";

const SATELLITE_PROFILES = {
  sentinel2: {
    title: "Sentinel-2 L2A",
    focus: "Best for weekly farm checks & early leaf stress",
    specs: "10–20 m detail · 12 bands + Red-Edge",
    revisit: "~5d revisit",
    activeMetrics: "Greenness · Leaf Health · Moisture · Spectral Match",
  },
  emit: {
    title: "NASA EMIT L2A",
    focus: "Best for deep spectral diagnosis & fine stress patterns",
    specs: "60 m pixels · 285 continuous light bands",
    revisit: "Irregular ISS orbit",
    activeMetrics: "Full Spectrum · Leaf Health · Moisture · Red-Edge Slope",
  },
  landsat: {
    title: "Landsat 8/9 L2",
    focus: "Best for filling cloudy gaps & multi-year history",
    specs: "30 m detail · Thermal band included · No Red-Edge",
    revisit: "~8d revisit",
    activeMetrics: "Greenness · Moisture · Spectral Match (weights adjusted)",
  },
} as const;

function FieldHealthGauge({
  score,
  healthyPct,
  stressedPct,
}: {
  score: number;
  healthyPct: number;
  stressedPct: number;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const strokeColor =
    clamped >= 75
      ? "#2E7D32"
      : clamped >= 55
        ? "#D6A600"
        : clamped >= 30
          ? "#DD751E"
          : "#B83232";
  const verdict =
    clamped >= 75
      ? "Mostly healthy"
      : clamped >= 55
        ? "Mild watch"
        : clamped >= 30
          ? "Check stressed zones"
          : "Action needed soon";

  return (
    <div className="atlas-soft-panel flex items-center gap-3.5 p-3.5 text-xs">
      <div className="relative h-20 w-20 shrink-0">
        <svg
          viewBox="0 0 88 88"
          className="h-full w-full -rotate-90"
          role="img"
          aria-label={`Common crop health score ${clamped} out of 100`}
        >
          <circle
            cx="44"
            cy="44"
            r={radius}
            fill="none"
            stroke="#DCE3EB"
            strokeWidth="8"
          />
          <circle
            cx="44"
            cy="44"
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-700 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          <span className="tabular-mono text-lg font-bold text-atlas-text">
            {clamped}
          </span>
          <span className="text-[9px] font-medium text-atlas-muted">/ 100</span>
        </div>
      </div>

      <div className="min-w-0 space-y-1">
        <p className="font-semibold text-atlas-text">Common Crop Health</p>
        <p className="text-[11px] font-medium" style={{ color: strokeColor }}>
          {verdict}
        </p>
        <p className="text-[11px] text-atlas-muted">
          {healthyPct.toFixed(0)}% Healthy · {stressedPct.toFixed(0)}% Stressed
        </p>
      </div>
    </div>
  );
}

export function OverviewDashboard() {
  const router = useRouter();
  const {
    selectedRegion,
    setCustomRegion,
    selectedSensor,
    scenes,
    loadingScenes,
    scenesError,
    selectedSceneId,
    selectedScene,
    selectScene,
    selectedDate,
    activeLayer,
    setActiveLayer,
    selectedPixel,
    setSelectedPixel,
    tileMetadata,
    loadingTileMetadata,
    tileMetadataError,
    summary,
    loadingSummary,
    summaryError,
    health,
  } = useAtlas();

  const metrics = [
    {
      id: "analyzed-area",
      label: "Crop Area Checked",
      value: summary ? summary.analyzed_area_ha.toFixed(1) : "Not analyzed",
      unit: "ha",
      reason: summary
        ? `${summary.eligible_pixels.toLocaleString()} crop spots`
        : "Select a ready image",
    },
    {
      id: "stress-area",
      label: "Stressed Crop Area",
      value: summary
        ? summary.potential_stress_area_ha.toFixed(1)
        : "Not analyzed",
      unit: "ha",
      reason: summary
        ? "Mild, moderate & high stress"
        : "Select a ready image",
    },
    {
      id: "severe-area",
      label: "High-Stress Area",
      value: summary ? summary.severe_stress_area_ha.toFixed(1) : "Not analyzed",
      unit: "ha",
      reason: summary
        ? "Check these fields first"
        : "Select a ready image",
    },
    {
      id: "usable-coverage",
      label: "Clear Sky View",
      value: summary ? summary.usable_coverage_pct.toFixed(1) : "Not analyzed",
      unit: "%",
      reason: summary
        ? `${summary.valid_observation_pixels.toLocaleString()} clear · ${summary.excluded_pixels.toLocaleString()} skipped`
        : "Waiting for image",
    },
  ];

  const sortedScenes = useMemo(() => sortScenesForUi(scenes), [scenes]);
  const filteredScenes = useMemo(
    () => sortedScenes.filter((scene) => scene.sensor === selectedSensor),
    [sortedScenes, selectedSensor],
  );
  const latestReadyScene = useMemo(
    () => filteredScenes.find((scene) => scene.is_prepared) ?? null,
    [filteredScenes],
  );
  const profile = SATELLITE_PROFILES[selectedSensor];

  const [intelligence, setIntelligence] =
    useState<SceneIntelligenceResponse | null>(null);
  const [loadingIntelligence, setLoadingIntelligence] = useState(false);
  const [temporalDelta, setTemporalDelta] = useState<DateToDateDelta | null>(
    null,
  );
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    if (!selectedSceneId || !selectedScene?.is_prepared) {
      setIntelligence(null);
      setLoadingIntelligence(false);
      setTemporalDelta(null);
      return;
    }
    const controller = new AbortController();
    const aoiPayload = selectedRegion ? { bbox: selectedRegion.bbox } : null;
    setLoadingIntelligence(true);
    void postAnalysisIntelligence(
      {
        scene_id: selectedSceneId,
        aoi: aoiPayload,
        max_clusters: 5,
      },
      controller.signal,
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setIntelligence(res);
          setLoadingIntelligence(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setIntelligence(null);
          setLoadingIntelligence(false);
        }
      });

    void generateDistrictReport(
      {
        scene_id: selectedSceneId,
        aoi: aoiPayload,
        scope_type: "user_aoi",
        scope_name: selectedRegion?.label ?? "Selected Field Area",
        top_k_zones: 3,
        use_llm_wording: false,
      },
      controller.signal,
    )
      .then((report) => {
        if (!controller.signal.aborted) {
          setTemporalDelta(report.temporal_delta ?? null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setTemporalDelta(null);
        }
      });

    return () => controller.abort();
  }, [selectedSceneId, selectedScene?.is_prepared, selectedRegion]);

  const handleQuickPdfExport = useCallback(async () => {
    if (!selectedSceneId || !selectedScene?.is_prepared || exportingPdf) return;
    setExportingPdf(true);
    try {
      const { blob, filename } = await exportDistrictReport(
        {
          scene_id: selectedSceneId,
          aoi: selectedRegion ? { bbox: selectedRegion.bbox } : null,
          scope_type: "user_aoi",
          scope_name: selectedRegion?.label ?? "Selected Field Area",
          top_k_zones: 5,
          use_llm_wording: false,
        },
        "pdf",
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      // Quietly fail; user can retry or use full District Reports page.
    } finally {
      setExportingPdf(false);
    }
  }, [selectedSceneId, selectedScene?.is_prepared, selectedRegion, exportingPdf]);

  const handleClusterInspect = useCallback(
    (cluster: FieldClusterZone) => {
      setSelectedPixel({
        lon: cluster.centroid_lon,
        lat: cluster.centroid_lat,
      });
      router.push("/microscope");
    },
    [setSelectedPixel, router],
  );

  const priorityClusters = useMemo(
    () =>
      (intelligence?.clusters ?? [])
        .filter((c) => c.risk_level === "elevated" || c.risk_level === "critical")
        .slice(0, 2),
    [intelligence],
  );

  const severityRows = summary
    ? [
        {
          key: "healthy",
          label: severityLabel("healthy"),
          hint: "Normal green leaf & moisture signal",
          count: summary.severity_counts.healthy ?? 0,
        },
        {
          key: "mild_stress",
          label: severityLabel("mild_stress"),
          hint: "Early dip in water or vigor",
          count:
            summary.severity_counts.mild ??
            summary.severity_counts.mild_stress ??
            0,
        },
        {
          key: "moderate_stress",
          label: severityLabel("moderate_stress"),
          hint: "Clear stress — worth inspecting",
          count:
            summary.severity_counts.moderate ??
            summary.severity_counts.moderate_stress ??
            0,
        },
        {
          key: "severe_stress",
          label: severityLabel("severe_stress"),
          hint: "High stress — prioritize field check",
          count:
            summary.severity_counts.severe ??
            summary.severity_counts.severe_stress ??
            0,
        },
        {
          key: "excluded",
          label: "Skipped Areas",
          hint: "Clouds, shadows, bare soil, water, or roofs",
          count: summary.excluded_pixels,
        },
      ]
    : [];

  const healthyCount = summary?.severity_counts.healthy ?? 0;
  const eligibleTotal = summary ? Math.max(1, summary.eligible_pixels) : 1;
  const healthyCropPct = summary
    ? Math.min(100, (healthyCount / eligibleTotal) * 100)
    : null;
  const stressedCropPct =
    summary && healthyCropPct !== null
      ? Math.max(0, 100 - healthyCropPct)
      : null;

  const handleMapPixelClick = useCallback(
    (lon: number, lat: number) => {
      setSelectedPixel({ lon, lat });
      router.push("/microscope");
    },
    [setSelectedPixel, router],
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
    },
    [setCustomRegion],
  );

  return (
    <div key={selectedSensor} className="atlas-enter space-y-4">
      {/* Satellite-optimized context bar (centralized satellite chosen from left Sidebar) */}
      <section
        aria-label="Observation context"
        className="atlas-card flex flex-wrap items-center justify-between gap-4 bg-[linear-gradient(135deg,#FFFFFF_0%,#F2F7FF_100%)] p-4"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-atlas-primary px-2.5 py-0.5 text-[10px] font-semibold text-white">
              {profile.title}
            </span>
            <span className="text-[11px] font-medium text-atlas-primary">
              {profile.specs}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-atlas-skySoft px-2.5 py-0.5 text-[10px] font-medium text-atlas-primary">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {profile.revisit}
            </span>
          </div>
          <p className="text-xs font-medium text-atlas-text">{profile.focus}</p>
          <p className="text-[11px] text-atlas-muted">
            Active scores: {profile.activeMetrics}
          </p>
        </div>

        <div className="flex w-full flex-wrap items-end gap-2 md:w-auto">
          <label className="min-w-[220px] flex-1 space-y-1 text-xs md:w-[320px]">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-atlas-muted">
                Satellite Image
              </span>
              {selectedScene && (
                <span className="tabular-mono text-[10px] font-medium text-atlas-primary">
                  {selectedDate} · {formatSceneAge(selectedScene.acquired_at)}
                </span>
              )}
            </div>
            <select
              id="overview-scene-select"
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="h-10 w-full rounded-full border border-atlas-border bg-white px-4 text-xs font-medium text-atlas-text shadow-sm transition-colors hover:border-atlas-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <option value="">No image selected</option>
              {filteredScenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {formatSceneOptionLabel(scene)}
                </option>
              ))}
            </select>
          </label>

          {selectedScene?.is_prepared && (
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleQuickPdfExport()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-atlas-border bg-white px-4 text-xs font-semibold text-atlas-primary shadow-sm transition-colors hover:border-atlas-primary/60 hover:bg-atlas-skySoft disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{exportingPdf ? "Exporting…" : "Quick PDF"}</span>
            </button>
          )}
        </div>
      </section>

      {!selectedSceneId && latestReadyScene && (
        <section
          aria-label="Quick start orbital map"
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-atlas-spaceBorder/40 bg-[linear-gradient(135deg,#0B1730_0%,#153166_60%,#1B438F_100%)] px-5 py-3.5 text-white shadow-[0_14px_34px_-16px_rgba(11,23,48,0.45)]"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
              Quick Start
            </p>
            <p className="text-sm text-slate-100">
              Open the latest ready{" "}
              <span className="font-semibold text-white">
                {formatSensorName(latestReadyScene.sensor)}
              </span>{" "}
              image from{" "}
              <span className="tabular-mono font-semibold text-sky-200">
                {latestReadyScene.acquired_at.slice(0, 10)}
              </span>
              .
            </p>
          </div>
          <button
            type="button"
            onClick={() => selectScene(latestReadyScene.scene_id)}
            className="inline-flex h-9 shrink-0 items-center rounded-full bg-atlas-spaceGlow px-5 text-xs font-semibold text-atlas-spaceDeep shadow-sm transition-colors hover:bg-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Open Latest Map
          </button>
        </section>
      )}

      {scenesError && (
        <StatusBanner
          title="Could not load image list"
          detail={scenesError}
        />
      )}

      {/* Four concise farmer-readable summary metrics */}
      <section
        aria-label="Regional summary metrics"
        className="grid grid-cols-2 gap-3.5 xl:grid-cols-4"
      >
        {metrics.map((metric) => (
          <div
            key={metric.id}
            className="atlas-card bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] px-5 py-4"
          >
            <p className="text-xs font-medium text-atlas-muted">
              {metric.label}
            </p>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-heading text-xl font-bold tracking-tight text-atlas-text">
                {loadingSummary && selectedSceneId ? "Computing…" : metric.value}
              </span>
              <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[11px] font-medium text-atlas-primary">
                {summary ? metric.unit : `— ${metric.unit}`}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-atlas-muted">{metric.reason}</p>
          </div>
        ))}
      </section>

      {/* Change vs Previous Pass trend pill (real same-sensor temporal delta) */}
      {temporalDelta && temporalDelta.common_eligible_pixels > 0 && (() => {
        const dNdvi = temporalDelta.mean_delta_ndvi;
        const dSev = temporalDelta.mean_delta_severity_0_100;
        const improving =
          (dSev !== null && dSev <= -2) || (dNdvi !== null && dNdvi >= 0.03);
        const worsening =
          (dSev !== null && dSev >= 2) || (dNdvi !== null && dNdvi <= -0.03);
        const statusLabel = improving
          ? "Improving"
          : worsening
            ? "Needs Watch"
            : "Stable";
        const TrendIcon = improving
          ? TrendingUp
          : worsening
            ? TrendingDown
            : Minus;
        const fmtSigned = (v: number, digits: number) =>
          `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;

        return (
          <section
            aria-label="Change since last satellite pass"
            className="atlas-card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-atlas-skySoft px-2.5 py-1 font-semibold text-atlas-primary">
                <TrendIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
              <span className="font-medium text-atlas-text">
                Change vs {temporalDelta.days_between} day
                {temporalDelta.days_between === 1 ? "" : "s"} ago
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              {dNdvi !== null && (
                <span className="tabular-mono rounded-full bg-atlas-skyTint px-2.5 py-1 text-atlas-text">
                  Greenness: <strong>{fmtSigned(dNdvi, 2)}</strong>
                </span>
              )}
              {dSev !== null && (
                <span className="tabular-mono rounded-full bg-atlas-skyTint px-2.5 py-1 text-atlas-text">
                  Stress: <strong>{fmtSigned(dSev, 1)}</strong> pts
                </span>
              )}
              <span className="text-atlas-muted">
                {temporalDelta.common_eligible_pixels.toLocaleString()} matched spots
              </span>
            </div>
          </section>
        );
      })()}

      {/* Main dominant map + merged Field Health & Observation Dates panel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section
          aria-label="Map workspace"
          className="atlas-card flex flex-col gap-3.5 p-5 lg:col-span-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Field Health Map
              </h2>
              <p className="text-xs text-atlas-muted">
                Click any spot on a ready map to inspect it.
              </p>
            </div>

            <div
              role="group"
              aria-label="Overview map layer"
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
          </div>

          {loadingSummary && selectedSceneId ? (
            <StatusBanner
              tone="accent"
              loading
              estimatedSeconds={3}
              title="Checking field health"
              detail="Calculating crop stress and coverage."
            />
          ) : null}

          {tileMetadataError && selectedSceneId ? (
            <StatusBanner
              title="Map unavailable"
              detail={tileMetadataError}
              action={<SceneRecoveryActions />}
            />
          ) : null}

          <AtlasMap
            sceneId={selectedSceneId}
            tileMetadata={tileMetadata}
            layer={activeLayer}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={selectedRegion?.bbox ?? null}
            selectedPixel={selectedPixel}
            loadingOverlay={loadingTileMetadata || loadingSummary}
            onPixelClick={handleMapPixelClick}
            onLocationSelect={handleLocationSelect}
            clusters={intelligence?.clusters}
            onClusterClick={handleClusterInspect}
            heightClass="h-[480px] sm:h-[560px]"
            ariaLabel="Overview agricultural health map"
          />

          <MapLegend layer={activeLayer} metadata={tileMetadata} />
        </section>

        {/* Merged Right Panel: Field Health Breakdown + Observation Dates */}
        <section
          aria-label="Severity distribution and status"
          className="atlas-card flex flex-col justify-between gap-4 p-5 lg:col-span-4"
        >
          <div className="space-y-4">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Field Health &amp; Dates
              </h2>
              <p className="mt-0.5 text-xs text-atlas-muted">
                {summary
                  ? `${summary.total_pixels.toLocaleString()} spots checked`
                  : "Pick a ready image below to see crop health."}
              </p>
            </div>

            {summary ? (
              <div className="space-y-3">
                {healthyCropPct !== null && stressedCropPct !== null && (
                  <FieldHealthGauge
                    score={healthyCropPct}
                    healthyPct={healthyCropPct}
                    stressedPct={stressedCropPct}
                  />
                )}

                {(summary.excluded_pixels > 0 ||
                  summary.naive_baseline_flagged_pixels > 0) && (
                  <div className="flex items-start gap-2 rounded-2xl bg-atlas-skySoft/75 px-3 py-2.5 text-[11px] leading-snug text-atlas-text">
                    <ShieldCheck
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-atlas-primary"
                      aria-hidden="true"
                    />
                    <span>
                      Smart masking skipped{" "}
                      <strong className="tabular-mono">
                        {summary.excluded_pixels.toLocaleString()}
                      </strong>{" "}
                      non-crop spots (clouds, soil, roofs)
                      {summary.naive_baseline_flagged_pixels > 0 ? (
                        <>
                          {" "}
                          — avoiding{" "}
                          <strong className="tabular-mono">
                            {summary.naive_baseline_flagged_pixels.toLocaleString()}
                          </strong>{" "}
                          naive alerts.
                        </>
                      ) : (
                        "."
                      )}
                    </span>
                  </div>
                )}

                {priorityClusters.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-atlas-text">
                      What to Check First
                    </p>
                    {priorityClusters.map((cluster) => (
                      <button
                        key={cluster.zone_id}
                        type="button"
                        onClick={() => handleClusterInspect(cluster)}
                        className="flex w-full items-center justify-between gap-2 rounded-2xl bg-atlas-skyTint/90 px-3 py-2 text-left text-[11px] transition-colors hover:bg-atlas-skySoft"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                            style={{
                              backgroundColor:
                                cluster.risk_level === "critical"
                                  ? "#B83232"
                                  : "#DD751E",
                            }}
                          >
                            {cluster.rank}
                          </span>
                          <span className="truncate font-medium text-atlas-text">
                            {cluster.cluster_label}
                          </span>
                          <span className="tabular-mono shrink-0 text-atlas-muted">
                            {cluster.area_ha.toFixed(1)} ha
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-atlas-primary">
                          Inspect
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {severityRows.map((row) => {
                  const pct =
                    summary.total_pixels > 0
                      ? (row.count / summary.total_pixels) * 100
                      : 0;
                  return (
                    <div key={row.key} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-atlas-text">
                          {row.label}
                        </span>
                        <span className="tabular-mono text-atlas-muted">
                          {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-atlas-skySoft">
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${Math.min(100, pct).toFixed(1)}%`,
                            backgroundColor:
                              SEVERITY_COLORS[row.key] ?? "#9BA8B7",
                          }}
                        />
                      </div>
                      <p className="text-[10px] text-atlas-muted">{row.hint}</p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <dl className="atlas-soft-panel space-y-2 p-3.5 text-xs">
                <div className="flex items-center justify-between border-b border-atlas-border/60 pb-1.5">
                  <dt className="text-atlas-muted">System</dt>
                  <dd className="tabular-mono font-medium text-atlas-text">
                    {health?.reachable
                      ? "Ready"
                      : health?.error ?? "Checking..."}
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-atlas-border/60 pb-1.5">
                  <dt className="text-atlas-muted">Saved Images</dt>
                  <dd className="tabular-mono font-medium text-atlas-text">
                    {loadingScenes ? "Loading..." : `${scenes.length}`}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-atlas-muted">Satellites Active</dt>
                  <dd className="tabular-mono font-medium text-atlas-primary">
                    {health?.reachable
                      ? `${health.data?.sources.filter((s) => s.status === "available").length ?? 2} / 3`
                      : "—"}
                  </dd>
                </div>
                {summaryError && selectedSceneId && (
                  <p className="pt-1 text-atlas-muted">{summaryError}</p>
                )}
              </dl>
            )}

            {/* Merged Observation Dates */}
            <div className="space-y-2.5 border-t border-atlas-border/60 pt-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs font-semibold text-atlas-text">
                    Available Images
                  </h3>
                  <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-primary">
                    {filteredScenes.length}
                  </span>
                </div>
                <Link
                  href="/explorer"
                  className="text-[11px] font-medium text-atlas-primary hover:underline"
                >
                  Find More →
                </Link>
              </div>
              {filteredScenes.length === 0 ? (
                <p className="text-xs text-atlas-muted">
                  No images saved for this satellite yet. Open Data Explorer to find or add one.
                </p>
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {filteredScenes.map((scene) => {
                    const active = scene.scene_id === selectedSceneId;
                    return (
                      <button
                        key={scene.scene_id}
                        type="button"
                        onClick={() => selectScene(scene.scene_id)}
                        aria-pressed={active}
                        className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                          active
                            ? "border border-atlas-primary/60 bg-atlas-skySoft shadow-sm"
                            : "border border-transparent bg-atlas-skyTint/80 hover:border-atlas-primary/35 hover:bg-atlas-skySoft/70"
                        }`}
                      >
                        <div>
                          <span className="tabular-mono block font-semibold text-atlas-text">
                            {scene.acquired_at.slice(0, 10)}
                          </span>
                          <span className="text-[10px] text-atlas-muted">
                            {formatSensorName(scene.sensor)} ·{" "}
                            {scene.cloud_cover_pct !== null
                              ? `${scene.cloud_cover_pct.toFixed(0)}% cloud`
                              : "Cloud —"}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                            scene.is_prepared
                              ? "bg-atlas-primary text-white"
                              : "bg-white text-atlas-muted"
                          }`}
                        >
                          {sceneStatusTag(scene)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-atlas-border pt-2.5 text-xs">
            <Link
              href="/microscope"
              className="font-medium text-atlas-primary hover:underline"
            >
              Open Spectral Microscope →
            </Link>
            <Link
              href="/reports"
              className="font-medium text-atlas-muted hover:text-atlas-text"
            >
              District Reports →
            </Link>
          </div>
        </section>
      </div>

      {/* Cloud Mask, ML Crop Risk Forecast & Spatial-Spectral Field Clusters */}
      {(loadingIntelligence || intelligence) && (
        <IntelligenceCard
          data={intelligence}
          loading={loadingIntelligence}
          onInspectCluster={handleClusterInspect}
        />
      )}
    </div>
  );
}
