"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Cloud,
  Minus,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { AtlasMap, type ViewportState } from "@/components/maps/AtlasMap";
import type { DateToDateDelta } from "@/lib/api/reports";
import type {
  AnalysisSummaryResponse,
  SceneIntelligenceResponse,
  SceneRecord,
  SceneTileMetadataResponse,
} from "@/lib/api/types";
import { formatSensorName } from "@/lib/formatters";
import type { CompareSummaryResponse } from "@/app/api/ai/compare/route";

export interface ComparedPassData {
  scene: SceneRecord;
  summary: AnalysisSummaryResponse;
  intelligence: SceneIntelligenceResponse | null;
  tileMetadata: SceneTileMetadataResponse | null;
}

interface PassCompareModalProps {
  open: boolean;
  onClose: () => void;
  passes: ComparedPassData[];
  temporalDelta: DateToDateDelta | null;
  aiSummary: CompareSummaryResponse | null;
  loadingAi: boolean;
  aoiBbox: [number, number, number, number] | null;
  differentRegions?: boolean;
}

function getAreaHa(
  summary: AnalysisSummaryResponse,
  key: "healthy" | "mild" | "moderate" | "severe",
): number {
  const count =
    summary.severity_counts[key] ??
    summary.severity_counts[`${key}_stress`] ??
    0;
  const pxAreaHa = (summary.analysis_resolution_m * summary.analysis_resolution_m) / 10000;
  return Number((count * pxAreaHa).toFixed(1));
}

export function PassCompareModal({
  open,
  onClose,
  passes,
  temporalDelta,
  aiSummary,
  loadingAi,
  aoiBbox,
  differentRegions = false,
}: PassCompareModalProps) {
  const [sharedViewport, setSharedViewport] = useState<ViewportState | null>(
    null,
  );
  const [superpixelMode, setSuperpixelMode] = useState<boolean>(false);
  const [mounted, setMounted] = useState<boolean>(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!mounted || !open || passes.length < 2) return null;

  const sorted = [...passes].sort((a, b) =>
    a.scene.acquired_at.localeCompare(b.scene.acquired_at),
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const firstCropHa = first.summary.analyzed_area_ha;
  const lastCropHa = last.summary.analyzed_area_ha;
  const firstHealthyHa = getAreaHa(first.summary, "healthy");
  const lastHealthyHa = getAreaHa(last.summary, "healthy");
  const firstStressedHa = first.summary.potential_stress_area_ha;
  const lastStressedHa = last.summary.potential_stress_area_ha;
  const firstSevereHa = first.summary.severe_stress_area_ha;
  const lastSevereHa = last.summary.severe_stress_area_ha;
  const firstStressPct =
    (firstStressedHa / Math.max(0.1, firstCropHa)) * 100;
  const lastStressPct =
    (lastStressedHa / Math.max(0.1, lastCropHa)) * 100;
  const stressPctDiff = lastStressPct - firstStressPct;
  const TrendIcon =
    stressPctDiff <= -2
      ? TrendingUp
      : stressPctDiff >= 2
        ? TrendingDown
        : Minus;
  const trendLabel =
    stressPctDiff <= -2
      ? "Crop Improving"
      : stressPctDiff >= 2
        ? "More Stress Detected"
        : "Mostly Stable";

  const fmtSigned = (v: number, unit: string, digits = 1) =>
    `${v > 0 ? "+" : ""}${v.toFixed(digits)}${unit}`;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pass-compare-title"
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6"
    >
      {/* Blurred backdrop — click anywhere outside to close */}
      <div
        className="fixed inset-0 bg-atlas-spaceDeep/45 backdrop-blur-md transition-opacity"
        onClick={onClose}
      />

      {/* Centered popup card */}
      <div className="atlas-enter relative z-10 flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-atlas-border bg-[#F6F9FD] shadow-2xl">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-atlas-border bg-white px-5 py-4">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="pass-compare-title"
                className="font-heading text-lg font-semibold text-atlas-text"
              >
                Satellite Pass Comparison
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-atlas-skySoft px-2.5 py-0.5 text-[11px] font-semibold text-atlas-primary">
                <TrendIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {differentRegions ? "Different Regions" : trendLabel}
              </span>
            </div>
            <p className="text-xs text-atlas-muted">
              {differentRegions
                ? `Comparing ${sorted.length} separate regions side by side · Each heatmap fits its own area`
                : `Comparing ${sorted.length} dates over the exact same region${
                    aoiBbox
                      ? ` (${aoiBbox[1].toFixed(3)}N–${aoiBbox[3].toFixed(3)}N, ${aoiBbox[0].toFixed(3)}E–${aoiBbox[2].toFixed(3)}E)`
                      : ""
                  } · Heatmaps locked together`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={superpixelMode}
              onClick={() => setSuperpixelMode((prev) => !prev)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                superpixelMode
                  ? "border-atlas-primary bg-atlas-primary text-white shadow-sm"
                  : "border-atlas-border bg-atlas-skyTint text-atlas-text hover:border-atlas-primary/50"
              }`}
              title="Toggle SLIC superpixel smoothing across all comparison heatmaps"
            >
              {superpixelMode ? "Superpixels: On" : "Superpixels: Off"}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close comparison popup"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-atlas-border bg-atlas-skyTint text-atlas-muted transition-colors hover:border-atlas-primary/50 hover:text-atlas-text"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* Plain-English AI Summary */}
          <section
            aria-label="Simple AI comparison summary"
            className="rounded-3xl border border-atlas-primary/20 bg-[linear-gradient(135deg,#FFFFFF_0%,#EDF4FF_100%)] p-4 shadow-sm"
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-atlas-primary text-white">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-atlas-primary">
                  Simple Field Summary
                </p>
                {loadingAi ? (
                  <p className="animate-pulse text-sm text-atlas-muted">
                    Writing a simple comparison summary…
                  </p>
                ) : aiSummary ? (
                  <>
                    <p className="font-heading text-base font-semibold text-atlas-text">
                      {aiSummary.summary}
                    </p>
                    <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2">
                      <ul className="space-y-1 text-xs text-atlas-text">
                        {aiSummary.changes.map((line, i) => (
                          <li key={`ch-${i}`} className="flex items-start gap-1.5">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-atlas-primary" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                      <ul className="space-y-1 text-xs text-atlas-muted">
                        {aiSummary.recommendation.map((line, i) => (
                          <li key={`rec-${i}`} className="flex items-start gap-1.5">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2E7D32]" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <p className="text-[11px] text-atlas-muted">
                      {aiSummary.watchout}
                    </p>
                  </>
                ) : null}
              </div>
            </div>
          </section>

          {/* Synced Crop Health Heatmap Grid (2 to 4 passes) */}
          <section
            aria-label="Crop area heatmaps"
            className={`grid grid-cols-1 gap-3 ${sorted.length === 3 ? "lg:grid-cols-3" : "md:grid-cols-2"}`}
          >
            {sorted.map((item, idx) => {
              const cropHa = Math.max(0.1, item.summary.analyzed_area_ha);
              const healthyHa = getAreaHa(item.summary, "healthy");
              const mildHa = getAreaHa(item.summary, "mild");
              const modHa = getAreaHa(item.summary, "moderate");
              const sevHa = getAreaHa(item.summary, "severe");
              const hPct = (healthyHa / cropHa) * 100;
              const mPct = (mildHa / cropHa) * 100;
              const mdPct = (modHa / cropHa) * 100;
              const sPct = (sevHa / cropHa) * 100;
              const stressedPct = ((item.summary.potential_stress_area_ha) / cropHa) * 100;

              return (
                <article
                  key={item.scene.scene_id}
                  className="flex flex-col gap-2.5 rounded-3xl border border-atlas-border bg-white p-3.5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-atlas-text">
                        <span className="rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-bold text-atlas-primary">
                          Pass {idx + 1}
                        </span>
                        <span className="tabular-mono">
                          {item.scene.acquired_at.slice(0, 10)}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-atlas-muted">
                        {formatSensorName(item.scene.sensor)} ·{" "}
                        {item.summary.analyzed_area_ha.toFixed(1)} ha crop area
                      </p>
                      {differentRegions && item.tileMetadata && (
                        <p className="tabular-mono text-[10px] text-atlas-muted">
                          {item.tileMetadata.bbox_wgs84[1].toFixed(2)}N,{" "}
                          {item.tileMetadata.bbox_wgs84[0].toFixed(2)}E
                        </p>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-atlas-skyTint px-2 py-0.5 text-[10px] font-medium text-atlas-text">
                      <Cloud className="h-3 w-3 text-atlas-primary" aria-hidden="true" />
                      {item.summary.usable_coverage_pct.toFixed(0)}% clear
                    </span>
                  </div>

                  <AtlasMap
                    sceneId={item.scene.scene_id}
                    tileMetadata={item.tileMetadata}
                    layer="stress"
                    superpixelMode={superpixelMode}
                    footprintGeojson={item.scene.footprint_geojson}
                    aoiBbox={differentRegions ? item.tileMetadata?.bbox_wgs84 ?? null : aoiBbox}
                    compact
                    hideFooter
                    viewport={differentRegions ? null : sharedViewport}
                    onViewportChange={differentRegions ? undefined : setSharedViewport}
                    heightClass="h-[240px] sm:h-[260px]"
                    ariaLabel={`Crop health heatmap for ${item.scene.acquired_at.slice(0, 10)}`}
                  />

                  {/* Crop-area stacked severity bar */}
                  <div className="space-y-1.5">
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                      <div style={{ width: `${hPct}%`, backgroundColor: "#2E7D32" }} title={`Healthy ${healthyHa.toFixed(1)} ha`} />
                      <div style={{ width: `${mPct}%`, backgroundColor: "#D6A600" }} title={`Mild ${mildHa.toFixed(1)} ha`} />
                      <div style={{ width: `${mdPct}%`, backgroundColor: "#DD751E" }} title={`Moderate ${modHa.toFixed(1)} ha`} />
                      <div style={{ width: `${sPct}%`, backgroundColor: "#B83232" }} title={`High Stress ${sevHa.toFixed(1)} ha`} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#2E7D32] font-medium">
                        Healthy: {healthyHa.toFixed(1)} ha
                      </span>
                      <span className="text-[#B83232] font-medium">
                        Stressed: {stressedPct.toFixed(0)}% ({item.summary.potential_stress_area_ha.toFixed(1)} ha)
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>

          {/* Quantitative Crop-Area Delta Table */}
          <section
            aria-label="Crop area comparison metrics"
            className="rounded-3xl border border-atlas-border bg-white p-4 shadow-sm"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                {differentRegions
                  ? `Region Comparison (${first.scene.acquired_at.slice(0, 10)} vs ${last.scene.acquired_at.slice(0, 10)})`
                  : `Crop Area Change (${first.scene.acquired_at.slice(0, 10)} → ${last.scene.acquired_at.slice(0, 10)})`}
              </h3>
              {temporalDelta && temporalDelta.common_eligible_pixels > 0 && (
                <span className="tabular-mono rounded-full bg-atlas-skySoft px-2.5 py-0.5 text-[10px] font-medium text-atlas-primary">
                  {temporalDelta.common_eligible_pixels.toLocaleString()} exact matched crop spots
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead>
                  <tr className="border-b border-atlas-border text-[11px] text-atlas-muted">
                    <th className="py-2 pr-3 font-medium">Metric (Eligible Crop Area)</th>
                    <th className="py-2 px-3 font-medium">
                      {first.scene.acquired_at.slice(0, 10)}
                    </th>
                    <th className="py-2 px-3 font-medium">
                      {last.scene.acquired_at.slice(0, 10)}
                    </th>
                    <th className="py-2 pl-3 font-medium">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-atlas-border/60">
                  <tr>
                    <td className="py-2 pr-3 font-medium text-atlas-text">
                      Analyzed Crop Area
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {firstCropHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {lastCropHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono py-2 pl-3 text-atlas-muted">
                      {fmtSigned(lastCropHa - firstCropHa, " ha")}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-[#2E7D32]">
                      Healthy Crop Area
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {firstHealthyHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {lastHealthyHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono py-2 pl-3 font-semibold text-atlas-text">
                      {fmtSigned(lastHealthyHa - firstHealthyHa, " ha")}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-[#DD751E]">
                      Total Stressed Area
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {firstStressedHa.toFixed(1)} ha ({firstStressPct.toFixed(0)}%)
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {lastStressedHa.toFixed(1)} ha ({lastStressPct.toFixed(0)}%)
                    </td>
                    <td className="tabular-mono py-2 pl-3 font-semibold text-atlas-text">
                      {fmtSigned(lastStressedHa - firstStressedHa, " ha")}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-[#B83232]">
                      High-Stress Area
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {firstSevereHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {lastSevereHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono py-2 pl-3 font-semibold text-atlas-text">
                      {fmtSigned(lastSevereHa - firstSevereHa, " ha")}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-atlas-text">
                      Clear Sky Coverage
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {first.summary.usable_coverage_pct.toFixed(0)}%
                    </td>
                    <td className="tabular-mono py-2 px-3">
                      {last.summary.usable_coverage_pct.toFixed(0)}%
                    </td>
                    <td className="tabular-mono py-2 pl-3 text-atlas-muted">
                      {fmtSigned(
                        last.summary.usable_coverage_pct -
                          first.summary.usable_coverage_pct,
                        "%",
                        0,
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
