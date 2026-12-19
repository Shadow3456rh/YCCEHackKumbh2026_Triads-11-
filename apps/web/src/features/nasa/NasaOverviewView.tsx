"use client";

import React, { useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Clock,
  Download,
  Satellite,
  ShieldCheck,
} from "lucide-react";
import { IntelligenceCard } from "@/components/feedback/IntelligenceCard";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap } from "@/components/maps/AtlasMap";
import { MapLegend } from "@/components/maps/MapLegend";
import { exportDistrictReport } from "@/lib/api/reports";
import type { FieldClusterZone } from "@/lib/api/types";
import {
  formatSceneAge,
  formatSceneOptionLabel,
  sceneStatusTag,
  SEVERITY_COLORS,
  severityLabel,
  TILE_LAYERS,
} from "@/lib/formatters";
import { useNasaAtlas } from "./nasa-context";

function NasaHealthGauge({
  score,
  healthyPct,
  stressedPct,
}: {
  score: number;
  healthyPct: number;
  stressedPct: number;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const stroke =
    clamped >= 75
      ? "#2E7D32"
      : clamped >= 55
        ? "#D6A600"
        : clamped >= 30
          ? "#DD751E"
          : "#B83232";

  return (
    <div className="atlas-soft-panel flex items-center gap-3.5 p-3.5 text-xs">
      <div className="relative h-20 w-20 shrink-0">
        <svg viewBox="0 0 88 88" className="h-full w-full -rotate-90">
          <circle cx="44" cy="44" r={r} fill="none" stroke="#DCE3EB" strokeWidth="8" />
          <circle
            cx="44"
            cy="44"
            r={r}
            fill="none"
            stroke={stroke}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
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
        <p className="font-semibold text-atlas-text">Hyperspectral Crop Health</p>
        <p className="text-[11px] font-medium" style={{ color: stroke }}>
          {clamped >= 75
            ? "Mostly healthy"
            : clamped >= 55
              ? "Mild watch"
              : clamped >= 30
                ? "Inspect stressed zones"
                : "Action needed soon"}
        </p>
        <p className="text-[11px] text-atlas-muted">
          {healthyPct.toFixed(0)}% Healthy · {stressedPct.toFixed(0)}% Stressed
        </p>
      </div>
    </div>
  );
}

export function NasaOverviewView() {
  const router = useRouter();
  const {
    scenes,
    loadingScenes,
    scenesError,
    selectedSceneId,
    selectedScene,
    selectScene,
    activeLayer,
    setActiveLayer,
    area,
    setArea,
    selectedPixel,
    setSelectedPixel,
    tileMetadata,
    loadingTileMetadata,
    tileMetadataError,
    summary,
    loadingSummary,
    intelligence,
    loadingIntelligence,
  } = useNasaAtlas();

  const preparedCount = useMemo(
    () => scenes.filter((s) => s.is_prepared).length,
    [scenes],
  );

  const healthyCount = summary?.severity_counts.healthy ?? 0;
  const eligibleTotal = summary ? Math.max(1, summary.eligible_pixels) : 1;
  const healthyPct = summary
    ? Math.min(100, (healthyCount / eligibleTotal) * 100)
    : null;
  const stressedPct =
    summary && healthyPct !== null ? Math.max(0, 100 - healthyPct) : null;

  const metrics = [
    {
      label: "Crop Area Checked",
      value: summary ? summary.analyzed_area_ha.toFixed(1) : "Not analyzed",
      unit: "ha",
      hint: summary
        ? `${summary.eligible_pixels.toLocaleString()} EMIT 60 m pixels`
        : "Download & prepare an EMIT granule",
    },
    {
      label: "Stressed Crop Area",
      value: summary
        ? summary.potential_stress_area_ha.toFixed(1)
        : "Not analyzed",
      unit: "ha",
      hint: "Mild, moderate & high stress",
    },
    {
      label: "High-Stress Area",
      value: summary ? summary.severe_stress_area_ha.toFixed(1) : "Not analyzed",
      unit: "ha",
      hint: "Check these patches first",
    },
    {
      label: "Clear Hyperspectral View",
      value: summary ? summary.usable_coverage_pct.toFixed(1) : "Not analyzed",
      unit: "%",
      hint: summary
        ? `${summary.valid_observation_pixels.toLocaleString()} clear · ${summary.excluded_pixels.toLocaleString()} skipped`
        : "285 bands (H₂O vapor masked)",
    },
  ];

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
          label: "Skipped Areas",
          count: summary.excluded_pixels,
        },
      ]
    : [];

  const handleInspectSpot = useCallback(
    (lon: number, lat: number) => {
      setSelectedPixel({ lon, lat });
      router.push("/nasa/microscope");
    },
    [setSelectedPixel, router],
  );

  const handleClusterInspect = useCallback(
    (cluster: FieldClusterZone) => {
      setSelectedPixel({
        lon: cluster.centroid_lon,
        lat: cluster.centroid_lat,
      });
      router.push("/nasa/microscope");
    },
    [setSelectedPixel, router],
  );

  const handleQuickPdf = async () => {
    if (!selectedSceneId || !selectedScene?.is_prepared) return;
    try {
      const { blob, filename } = await exportDistrictReport(
        {
          scene_id: selectedSceneId,
          aoi: null,
          scope_type: "user_aoi",
          scope_name: `NASA EMIT — ${selectedScene.acquired_at.slice(0, 10)}`,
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
      // Non-blocking fallback to /nasa/reports
    }
  };

  return (
    <div className="atlas-enter space-y-4">
      {/* Dedicated NASA EMIT L2A Context Bar */}
      <section className="atlas-card flex flex-wrap items-center justify-between gap-4 bg-[linear-gradient(135deg,#0B1730_0%,#132D5E_55%,#1A3E82_100%)] p-4 text-white">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-atlas-spaceGlow px-2.5 py-0.5 text-[10px] font-bold text-atlas-spaceDeep">
              <Satellite className="h-3 w-3" aria-hidden="true" />
              NASA EMIT L2A
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-medium text-sky-200">
              285 Bands · 381–2493 nm · 60 m GLT
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-medium text-sky-200">
              <Clock className="h-3 w-3" aria-hidden="true" />
              ISS orbit swaths
            </span>
          </div>
          <p className="text-xs font-medium text-slate-100">
            Dedicated NASA Earthdata hyperspectral dashboard (`C2408750690-LPCLOUD`) — completely isolated from the Sentinel-2 / Landsat dashboard.
          </p>
          <p className="text-[11px] text-sky-200/80">
            {scenes.length} NASA granules indexed · {preparedCount} prepared locally
          </p>
        </div>

        <div className="flex w-full flex-wrap items-end gap-2 md:w-auto">
          <label className="min-w-[220px] flex-1 space-y-1 text-xs md:w-[300px]">
            <span className="block pl-1 text-[10px] font-semibold uppercase tracking-wider text-sky-200/85">
              NASA EMIT Granule
            </span>
            <select
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="h-10 w-full rounded-full border border-white/20 bg-white px-4 text-xs font-medium text-atlas-text shadow-sm"
            >
              <option value="">No EMIT granule selected</option>
              {scenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {formatSceneOptionLabel(scene)}
                </option>
              ))}
            </select>
          </label>
          {selectedScene?.is_prepared ? (
            <button
              type="button"
              onClick={() => void handleQuickPdf()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-atlas-spaceGlow px-4 text-xs font-semibold text-atlas-spaceDeep shadow-sm hover:bg-sky-300"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Quick PDF</span>
            </button>
          ) : (
            <Link
              href="/nasa/explorer"
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-atlas-spaceGlow px-4 text-xs font-semibold text-atlas-spaceDeep shadow-sm hover:bg-sky-300"
            >
              <span>Download Granule</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </section>

      {scenesError && (
        <StatusBanner title="Could not load NASA granules" detail={scenesError} />
      )}

      {/* KPI Row */}
      <section className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="atlas-card bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] px-5 py-4"
          >
            <p className="text-xs font-medium text-atlas-muted">{m.label}</p>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-heading text-xl font-bold tracking-tight text-atlas-text">
                {loadingSummary && selectedSceneId ? "Computing…" : m.value}
              </span>
              <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[11px] font-medium text-atlas-primary">
                {m.unit}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-atlas-muted">{m.hint}</p>
          </div>
        ))}
      </section>

      {/* Map + Side Panel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="atlas-card flex flex-col gap-3.5 p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                NASA EMIT Swath Map
              </h2>
              <p className="text-xs text-atlas-muted">
                Click any spot on a prepared granule to inspect its full 285-band spectrum.
              </p>
            </div>
            <div className="inline-flex rounded-full border border-atlas-border bg-atlas-skySoft p-1 text-xs">
              {TILE_LAYERS.map((layer) => (
                <button
                  key={layer.id}
                  type="button"
                  aria-pressed={activeLayer === layer.id}
                  onClick={() => setActiveLayer(layer.id)}
                  className={`rounded-full px-3 py-1 font-medium transition-colors ${
                    activeLayer === layer.id
                      ? "bg-atlas-primary text-white shadow-sm"
                      : "text-atlas-muted hover:text-atlas-text"
                  }`}
                >
                  {layer.label}
                </button>
              ))}
            </div>
          </div>

          {tileMetadataError && selectedSceneId && (
            <StatusBanner title="Granule not prepared" detail={tileMetadataError} />
          )}

          <AtlasMap
            sceneId={selectedScene?.is_prepared ? selectedSceneId : null}
            tileMetadata={tileMetadata}
            layer={activeLayer}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={area.bbox}
            selectedPixel={selectedPixel}
            clusters={intelligence?.clusters}
            onClusterClick={handleClusterInspect}
            onPixelClick={handleInspectSpot}
            onLocationSelect={(loc) => setArea({ label: loc.label, bbox: loc.bbox })}
            loadingOverlay={loadingTileMetadata || loadingSummary}
            heightClass="h-[460px] sm:h-[540px]"
            ariaLabel="NASA EMIT hyperspectral swath map"
          />

          <MapLegend layer={activeLayer} metadata={tileMetadata} />
        </section>

        <section className="atlas-card flex flex-col justify-between gap-4 p-5 lg:col-span-4">
          <div className="space-y-4">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                EMIT Health &amp; Granules
              </h2>
              <p className="mt-0.5 text-xs text-atlas-muted">
                {loadingScenes
                  ? "Checking NASA registry…"
                  : `${scenes.length} indexed · ${preparedCount} ready for 285-band inspection`}
              </p>
            </div>

            {summary && healthyPct !== null && stressedPct !== null ? (
              <div className="space-y-3">
                <NasaHealthGauge
                  score={healthyPct}
                  healthyPct={healthyPct}
                  stressedPct={stressedPct}
                />
                {summary.excluded_pixels > 0 && (
                  <div className="flex items-start gap-2 rounded-2xl bg-atlas-skySoft/75 px-3 py-2 text-[11px] text-atlas-text">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-atlas-primary" aria-hidden="true" />
                    <span>
                      Quality &amp; H₂O vapor masking filtered{" "}
                      <strong className="tabular-mono">
                        {summary.excluded_pixels.toLocaleString()}
                      </strong>{" "}
                      non-crop spots.
                    </span>
                  </div>
                )}
                {severityRows.map((row) => {
                  const pct =
                    summary.total_pixels > 0
                      ? (row.count / summary.total_pixels) * 100
                      : 0;
                  return (
                    <div key={row.key} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-atlas-text">{row.label}</span>
                        <span className="tabular-mono text-atlas-muted">
                          {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-atlas-skySoft">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, pct).toFixed(1)}%`,
                            backgroundColor: SEVERITY_COLORS[row.key] ?? "#9BA8B7",
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="atlas-soft-panel space-y-2 p-3.5 text-xs">
                <p className="font-semibold text-atlas-text">
                  Ready to explore NASA EMIT NetCDF data
                </p>
                <p className="text-[11px] text-atlas-muted">
                  Select any indexed granule below and download it in{" "}
                  <strong>NASA Data Explorer</strong> to unlock 285-band curves, cloud/H₂O masking, and ML field clusters.
                </p>
                <Link
                  href="/nasa/explorer"
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-atlas-primary px-3.5 text-[11px] font-semibold text-white hover:bg-atlas-primary/90"
                >
                  Open NASA Explorer
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
            )}

            <div className="space-y-2 border-t border-atlas-border/60 pt-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-atlas-text">
                  Indexed EMIT Granules ({scenes.length})
                </h3>
                <Link
                  href="/nasa/explorer"
                  className="text-[11px] font-medium text-atlas-primary hover:underline"
                >
                  Search More →
                </Link>
              </div>
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {scenes.slice(0, 15).map((sc) => {
                  const active = sc.scene_id === selectedSceneId;
                  return (
                    <button
                      key={sc.scene_id}
                      type="button"
                      onClick={() => selectScene(sc.scene_id)}
                      className={`flex w-full items-center justify-between rounded-2xl px-3 py-2 text-left text-xs transition-colors ${
                        active
                          ? "bg-atlas-skySoft ring-1 ring-atlas-primary/50"
                          : "bg-atlas-skyTint/80 hover:bg-atlas-skySoft/70"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="tabular-mono truncate font-semibold text-atlas-text">
                          {sc.acquired_at.slice(0, 10)}
                        </p>
                        <p className="truncate text-[10px] text-atlas-muted">
                          {formatSceneAge(sc.acquired_at)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          sc.is_prepared
                            ? "bg-atlas-primary text-white"
                            : "bg-white text-atlas-muted"
                        }`}
                      >
                        {sceneStatusTag(sc)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-atlas-border pt-2.5 text-xs">
            <Link href="/nasa/microscope" className="font-medium text-atlas-primary hover:underline">
              285-Band Microscope →
            </Link>
            <Link href="/nasa/reports" className="font-medium text-atlas-muted hover:text-atlas-text">
              EMIT Reports →
            </Link>
          </div>
        </section>
      </div>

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
