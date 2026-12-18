"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import {
  formatSceneAge,
  formatSceneShortId,
  SEVERITY_COLORS,
  severityLabel,
  TILE_LAYERS,
} from "@/lib/formatters";
import { useAtlas } from "@/lib/state/atlas-context";

export function OverviewDashboard() {
  const router = useRouter();
  const {
    selectedRegion,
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
    tileMetadataError,
    summary,
    loadingSummary,
    summaryError,
    health,
  } = useAtlas();

  const backendVersion = health?.data?.pipeline_version ?? "—";
  const lastCheck = health?.checkedAt
    ? new Date(health.checkedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";

  const metrics = [
    {
      id: "analyzed-area",
      label: "Analyzed Agricultural Area",
      value: summary ? summary.analyzed_area_ha.toFixed(1) : "Not analyzed",
      unit: "ha",
      reason: summary
        ? `${summary.eligible_pixels.toLocaleString()} / ${summary.total_pixels.toLocaleString()} eligible pixels (${summary.analysis_resolution_m} m grid)`
        : "No scene analyzed yet",
    },
    {
      id: "stress-area",
      label: "Potential Stress Area",
      value: summary
        ? summary.potential_stress_area_ha.toFixed(1)
        : "Not analyzed",
      unit: "ha",
      reason: summary
        ? "Mild + Moderate + Severe agricultural stress"
        : "Awaiting prepared spectral scene",
    },
    {
      id: "severe-area",
      label: "Severe Stress Area",
      value: summary ? summary.severe_stress_area_ha.toFixed(1) : "Not analyzed",
      unit: "ha",
      reason: summary
        ? `Baseline single-band flagged ${summary.naive_baseline_flagged_pixels.toLocaleString()} px`
        : "Awaiting quality-masked classification",
    },
    {
      id: "usable-coverage",
      label: "Usable Observation Coverage",
      value: summary ? summary.usable_coverage_pct.toFixed(1) : "Not analyzed",
      unit: "%",
      reason: summary
        ? `${summary.valid_observation_pixels.toLocaleString()} / ${summary.total_pixels.toLocaleString()} valid (${summary.excluded_pixels.toLocaleString()} excluded)`
        : "Cloud and mask denominator unavailable",
    },
  ];

  const sortedScenes = [...scenes].sort((a, b) =>
    b.acquired_at.localeCompare(a.acquired_at),
  );

  const severityRows = summary
    ? [
        {
          key: "healthy",
          label: severityLabel("healthy"),
          count: summary.severity_counts.healthy ?? 0,
        },
        {
          key: "mild_stress",
          label: severityLabel("mild_stress"),
          count:
            summary.severity_counts.mild ??
            summary.severity_counts.mild_stress ??
            0,
        },
        {
          key: "moderate_stress",
          label: severityLabel("moderate_stress"),
          count:
            summary.severity_counts.moderate ??
            summary.severity_counts.moderate_stress ??
            0,
        },
        {
          key: "severe_stress",
          label: severityLabel("severe_stress"),
          count:
            summary.severity_counts.severe ??
            summary.severity_counts.severe_stress ??
            0,
        },
        {
          key: "excluded",
          label: "Excluded Confounders / Cloud",
          count: summary.excluded_pixels,
        },
      ]
    : [];

  return (
    <div className="space-y-4">
      {/* Compact observation strip */}
      <section
        aria-label="Observation context"
        className="flex flex-wrap items-center justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface px-4 py-3 text-xs"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div>
            <span className="text-atlas-muted">Region: </span>
            <span className="font-medium text-atlas-text">
              {selectedRegion
                ? `${selectedRegion.label} (${selectedRegion.stateName})`
                : "Select a region"}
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
              Scene:
            </label>
            <select
              id="overview-scene-select"
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="h-7 max-w-[260px] rounded-md border border-atlas-border bg-atlas-bg px-2 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <option value="">No scene selected ({scenes.length} ready/indexed)</option>
              {sortedScenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {scene.acquired_at.slice(0, 10)} · {scene.sensor.toUpperCase()} ·{" "}
                  {formatSceneShortId(scene.scene_id)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="text-atlas-muted">Acquisition: </span>
            <span className="tabular-mono text-atlas-text">
              {selectedScene
                ? `${selectedDate} (${formatSceneAge(selectedScene.acquired_at)})`
                : selectedDate ?? "—"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-atlas-muted">
          <span>
            Pipeline:{" "}
            <span className="tabular-mono text-atlas-text">
              {backendVersion}
            </span>
          </span>
          <span>
            Last API check:{" "}
            <span className="tabular-mono text-atlas-text">{lastCheck}</span>
          </span>
        </div>
      </section>

      {scenesError && (
        <StatusBanner
          title="Scene registry query unavailable"
          detail={scenesError}
        />
      )}

      {/* Four honest summary metrics */}
      <section
        aria-label="Regional summary metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {metrics.map((metric) => (
          <div
            key={metric.id}
            className="rounded-atlas border border-atlas-border bg-atlas-surface p-4"
          >
            <p className="text-xs font-medium text-atlas-muted">
              {metric.label}
            </p>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="font-heading text-lg font-semibold text-atlas-text">
                {loadingSummary && selectedSceneId ? "Computing…" : metric.value}
              </span>
              <span className="tabular-mono text-xs text-atlas-muted">
                {summary ? metric.unit : `— ${metric.unit}`}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-atlas-muted">{metric.reason}</p>
          </div>
        ))}
      </section>

      {/* Main dominant map + severity breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section
          aria-label="Map workspace"
          className="flex flex-col justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface p-5 lg:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border pb-3">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Observation Coverage &amp; Stress Map
              </h2>
              <p className="text-xs text-atlas-muted">
                Click any covered pixel on the map to inspect its measured spectrum
                in Spectral Microscope.
              </p>
            </div>

            <div
              role="group"
              aria-label="Overview map layer"
              className="inline-flex rounded-lg border border-atlas-border bg-atlas-bg p-0.5 text-xs"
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
                        ? "bg-atlas-surface text-atlas-primary shadow-sm"
                        : "text-atlas-muted hover:text-atlas-text"
                    }`}
                  >
                    {layer.label}
                  </button>
                );
              })}
            </div>
          </div>

          {tileMetadataError && selectedSceneId ? (
            <StatusBanner
              title="Scene tiles unavailable"
              detail={tileMetadataError}
            />
          ) : null}

          <AtlasMap
            sceneId={selectedSceneId}
            tileMetadata={tileMetadata}
            layer={activeLayer}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={selectedRegion?.bbox ?? null}
            selectedPixel={selectedPixel}
            onPixelClick={(lon, lat) => {
              setSelectedPixel({ lon, lat });
              router.push("/microscope");
            }}
            heightClass="h-[340px] sm:h-[400px]"
            ariaLabel="Overview agricultural health map"
          />

          <MapLegend layer={activeLayer} metadata={tileMetadata} />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-atlas-border pt-2.5 text-xs text-atlas-muted">
            <span>
              Bounds:{" "}
              <span className="tabular-mono text-atlas-text">
                {selectedScene
                  ? selectedScene.bbox.map((v) => v.toFixed(3)).join(", ")
                  : selectedRegion
                    ? selectedRegion.bboxLabel
                    : "Not selected"}
              </span>
            </span>
            <div className="flex items-center gap-3">
              <Link
                href="/explorer"
                className="font-medium text-atlas-primary underline-offset-2 hover:underline"
              >
                Data Explorer
              </Link>
              <Link
                href="/microscope"
                className="font-medium text-atlas-primary underline-offset-2 hover:underline"
              >
                Open Microscope
              </Link>
            </div>
          </div>
        </section>

        <section
          aria-label="Severity distribution and status"
          className="flex flex-col justify-between rounded-atlas border border-atlas-border bg-atlas-surface p-5"
        >
          <div className="space-y-4">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Severity Distribution &amp; Status
              </h2>
              <p className="mt-0.5 text-xs text-atlas-muted">
                {summary
                  ? `Computed on ${summary.total_pixels.toLocaleString()} grid cells (${summary.config_version}).`
                  : "Severity breakdown populates once a normalized scene is selected."}
              </p>
            </div>

            {summary ? (
              <div className="space-y-3">
                {severityRows.map((row) => {
                  const pct =
                    summary.total_pixels > 0
                      ? (row.count / summary.total_pixels) * 100
                      : 0;
                  return (
                    <div key={row.key} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-atlas-text">
                          {row.label}
                        </span>
                        <span className="tabular-mono text-atlas-muted">
                          {row.count.toLocaleString()} px ({pct.toFixed(1)}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-atlas-bg">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, pct).toFixed(1)}%`,
                            backgroundColor:
                              SEVERITY_COLORS[row.key] ?? "#9BA8B7",
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <dl className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-atlas-border pb-2">
                  <dt className="text-atlas-muted">Backend API</dt>
                  <dd className="tabular-mono text-atlas-text">
                    {health?.reachable
                      ? `ok (v${health.data?.version ?? "0.1.0"})`
                      : health?.error ?? "Checking..."}
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-atlas-border pb-2">
                  <dt className="text-atlas-muted">Registered Scenes</dt>
                  <dd className="tabular-mono text-atlas-text">
                    {loadingScenes
                      ? "Loading..."
                      : `${scenes.length} scene(s)`}
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-atlas-border pb-2">
                  <dt className="text-atlas-muted">Earthdata Credentials</dt>
                  <dd className="tabular-mono text-atlas-text">
                    {health?.reachable
                      ? health.data?.credentials_configured.earthdata
                        ? "Configured"
                        : "Not configured"
                      : "Unknown"}
                  </dd>
                </div>
                {summaryError && selectedSceneId && (
                  <p className="text-atlas-muted">{summaryError}</p>
                )}
              </dl>
            )}
          </div>

          <div className="mt-4 rounded-lg border border-atlas-border bg-atlas-bg/60 p-3 text-xs text-atlas-muted">
            Green/yellow/orange/red colors are strictly reserved for computed
            vegetation stress categories.
          </div>
        </section>
      </div>

      {/* Real Observation Timeline */}
      <section
        aria-label="Observation timeline"
        className="rounded-atlas border border-atlas-border bg-atlas-surface p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-base font-semibold text-atlas-text">
            Observation Timeline
          </h2>
          <span className="tabular-mono text-xs text-atlas-muted">
            {scenes.length} observation{scenes.length === 1 ? "" : "s"} indexed
          </span>
        </div>

        {sortedScenes.length === 0 ? (
          <p className="mt-2 text-sm text-atlas-muted">
            No Sentinel-2 or EMIT acquisitions are selected or imported yet. Use
            Data Explorer to search live catalogs or import a local dataset.
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {sortedScenes.map((scene) => {
              const active = scene.scene_id === selectedSceneId;
              return (
                <button
                  key={scene.scene_id}
                  type="button"
                  onClick={() => selectScene(scene.scene_id)}
                  aria-pressed={active}
                  className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                    active
                      ? "border-atlas-primary bg-atlas-primary/5"
                      : "border-atlas-border bg-atlas-bg/50 hover:border-atlas-primary/50"
                  }`}
                >
                  <span className="tabular-mono font-semibold text-atlas-text">
                    {scene.acquired_at.slice(0, 10)} UTC
                  </span>
                  <span className="text-[11px] text-atlas-muted">
                    {scene.sensor.toUpperCase()} · {scene.acquisition_mode} ·{" "}
                    {scene.status}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
