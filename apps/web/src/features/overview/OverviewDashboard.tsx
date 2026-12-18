"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { IntelligenceCard } from "@/components/feedback/IntelligenceCard";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import { postAnalysisIntelligence } from "@/lib/api/runtime";
import type { SceneIntelligenceResponse } from "@/lib/api/types";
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
    activeMetrics: "Greenness · Leaf Health · Moisture · Spectral Match",
  },
  emit: {
    title: "NASA EMIT L2A",
    focus: "Best for deep spectral diagnosis & fine stress patterns",
    specs: "60 m pixels · 285 continuous light bands",
    activeMetrics: "Full Spectrum · Leaf Health · Moisture · Red-Edge Slope",
  },
  landsat: {
    title: "Landsat 8/9 L2",
    focus: "Best for filling cloudy gaps & multi-year history",
    specs: "30 m detail · Thermal band included · No Red-Edge",
    activeMetrics: "Greenness · Moisture · Spectral Match (weights adjusted)",
  },
} as const;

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

  useEffect(() => {
    if (!selectedSceneId || !selectedScene?.is_prepared) {
      setIntelligence(null);
      setLoadingIntelligence(false);
      return;
    }
    const controller = new AbortController();
    setLoadingIntelligence(true);
    void postAnalysisIntelligence(
      {
        scene_id: selectedSceneId,
        aoi: selectedRegion ? { bbox: selectedRegion.bbox } : null,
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
    return () => controller.abort();
  }, [selectedSceneId, selectedScene?.is_prepared, selectedRegion]);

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
          </div>
          <p className="text-xs font-medium text-atlas-text">{profile.focus}</p>
          <p className="text-[11px] text-atlas-muted">
            Active scores: {profile.activeMetrics}
          </p>
        </div>

        <label className="w-full space-y-1 text-xs md:w-[340px]">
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
                  <div className="atlas-soft-panel space-y-1.5 p-3.5 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-atlas-text">
                        Common Crop Health
                      </span>
                      <span className="tabular-mono font-bold text-atlas-primary">
                        {healthyCropPct.toFixed(0)} / 100
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-atlas-text">
                      {healthyCropPct.toFixed(0)}% Healthy ·{" "}
                      {stressedCropPct.toFixed(0)}% Stressed
                    </p>
                    <p className="text-[11px] leading-relaxed text-atlas-muted">
                      {stressedCropPct < 20
                        ? "Most active cropland in this image looks healthy."
                        : stressedCropPct < 45
                          ? "Some stress patches found; click orange/red areas to inspect."
                          : "Widespread stress detected; check orange/red zones first."}
                    </p>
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
          onInspectCluster={(cluster) => {
            setSelectedPixel({
              lon: cluster.centroid_lon,
              lat: cluster.centroid_lat,
            });
            router.push("/microscope");
          }}
        />
      )}
    </div>
  );
}
