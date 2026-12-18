"use client";

import React, { useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import {
  formatRegionDisplay,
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

export function OverviewDashboard() {
  const router = useRouter();
  const {
    selectedRegion,
    setCustomRegion,
    mode,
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
  const latestReadyScene = useMemo(
    () => sortedScenes.find((scene) => scene.is_prepared) ?? null,
    [sortedScenes],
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
    <div className="space-y-3.5">
      {/* Compact observation strip */}
      <section
        aria-label="Observation context"
        className="atlas-card flex flex-wrap items-center justify-between gap-2.5 bg-atlas-skyTint/70 px-4 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div>
            <span className="text-atlas-muted">Region: </span>
            <span className="font-medium text-atlas-text">
              {formatRegionDisplay(selectedRegion)}
            </span>
          </div>
          <div>
            <span className="text-atlas-muted">Mode: </span>
            <span className="font-medium capitalize text-atlas-text">
              {mode}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor="overview-scene-select" className="text-atlas-muted">
              Satellite Image:
            </label>
            <select
              id="overview-scene-select"
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="h-7 max-w-[270px] rounded-md border border-atlas-border bg-atlas-surface px-2 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <option value="">No image selected</option>
              {sortedScenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {formatSceneOptionLabel(scene)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="text-atlas-muted">Date: </span>
            <span className="tabular-mono text-atlas-text">
              {selectedScene
                ? `${selectedDate} · ${formatSceneAge(selectedScene.acquired_at)}`
                : selectedDate ?? "—"}
            </span>
          </div>
        </div>
      </section>

      {!selectedSceneId && latestReadyScene && (
        <section
          aria-label="Quick start orbital map"
          className="flex flex-wrap items-center justify-between gap-3 rounded-atlas border border-atlas-primary/25 bg-[linear-gradient(135deg,#0B1730_0%,#152C5B_100%)] px-4 py-3 text-white shadow-sm"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
              Quick Start
            </p>
            <p className="text-xs text-slate-200">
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
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-atlas-spaceGlow px-3.5 text-xs font-semibold text-atlas-spaceDeep transition-colors hover:bg-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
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
        className="grid grid-cols-2 gap-3 xl:grid-cols-4"
      >
        {metrics.map((metric) => (
          <div
            key={metric.id}
            className="atlas-card border-t-2 border-t-atlas-primary/70 px-4 py-3"
          >
            <p className="text-xs font-medium text-atlas-muted">
              {metric.label}
            </p>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-heading text-xl font-bold tracking-tight text-atlas-text">
                {loadingSummary && selectedSceneId ? "Computing…" : metric.value}
              </span>
              <span className="tabular-mono text-xs text-atlas-muted">
                {summary ? metric.unit : `— ${metric.unit}`}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-atlas-muted">{metric.reason}</p>
          </div>
        ))}
      </section>

      {/* Main dominant map + merged Field Health & Observation Dates panel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section
          aria-label="Map workspace"
          className="atlas-card flex flex-col gap-3 p-4 lg:col-span-8"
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
          className="atlas-card flex flex-col justify-between gap-4 p-4 lg:col-span-4"
        >
          <div className="space-y-3.5">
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
                  <div className="space-y-1.5 rounded-lg border border-atlas-border bg-atlas-bg/60 p-3 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-atlas-text">
                        Eligible Crop Health
                      </span>
                      <span className="tabular-mono font-bold text-atlas-text">
                        {healthyCropPct.toFixed(0)}% Healthy ·{" "}
                        {stressedCropPct.toFixed(0)}% Stressed
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-atlas-muted">
                      {stressedCropPct < 20
                        ? "Most active cropland in this scene looks healthy."
                        : stressedCropPct < 45
                          ? "Some mild-to-moderate stress patches found; click orange/red areas on the map to inspect."
                          : "Widespread stress detected; inspect orange/red zones in Spectral Microscope."}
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
                      <div className="h-2 w-full overflow-hidden rounded-full bg-atlas-bg">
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
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between border-b border-atlas-border pb-1.5">
                  <dt className="text-atlas-muted">System</dt>
                  <dd className="tabular-mono text-atlas-text">
                    {health?.reachable
                      ? "Ready"
                      : health?.error ?? "Checking..."}
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-atlas-border pb-1.5">
                  <dt className="text-atlas-muted">Saved Images</dt>
                  <dd className="tabular-mono text-atlas-text">
                    {loadingScenes
                      ? "Loading..."
                      : `${scenes.length}`}
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-atlas-border pb-1.5">
                  <dt className="text-atlas-muted">NASA Access</dt>
                  <dd className="tabular-mono text-atlas-text">
                    {health?.reachable
                      ? health.data?.credentials_configured.earthdata
                        ? "Ready"
                        : "Not set"
                      : "Unknown"}
                  </dd>
                </div>
                {summaryError && selectedSceneId && (
                  <p className="text-atlas-muted">{summaryError}</p>
                )}
              </dl>
            )}

            {/* Merged Observation Dates */}
            <div className="space-y-2 border-t border-atlas-border pt-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs font-semibold text-atlas-text">
                    Available Images
                  </h3>
                  <span className="tabular-mono rounded border border-atlas-border bg-atlas-bg px-1.5 py-0.5 text-[10px] text-atlas-muted">
                    {scenes.length}
                  </span>
                </div>
                <Link
                  href="/explorer"
                  className="text-[11px] font-medium text-atlas-primary hover:underline"
                >
                  Find More →
                </Link>
              </div>
              {sortedScenes.length === 0 ? (
                <p className="text-xs text-atlas-muted">
                  No images saved yet. Open Data Explorer to find or add one.
                </p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {sortedScenes.map((scene) => {
                    const active = scene.scene_id === selectedSceneId;
                    return (
                      <button
                        key={scene.scene_id}
                        type="button"
                        onClick={() => selectScene(scene.scene_id)}
                        aria-pressed={active}
                        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                          active
                            ? "border-atlas-primary bg-atlas-skySoft"
                            : "border-atlas-border bg-atlas-skyTint/60 hover:border-atlas-primary/50 hover:bg-atlas-skySoft/60"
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
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            scene.is_prepared
                              ? "bg-atlas-primary/10 text-atlas-primary"
                              : "bg-atlas-surface text-atlas-muted border border-atlas-border"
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
    </div>
  );
}
