"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Cloud,
  Compass,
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
  CompareMlFeatureDelta,
  CompareMlResponse,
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
  mlResult?: CompareMlResponse | null;
  loadingMl?: boolean;
  aoiBbox: [number, number, number, number] | null;
  differentRegions?: boolean;
}

function MlScoreRing({
  label,
  subtitle,
  score,
  color,
}: {
  label: string;
  subtitle: string;
  score: number;
  color: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const r = 24;
  const c = 2 * Math.PI * r;
  const dash = (clamped / 100) * c;
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border border-atlas-border/60 bg-white p-2.5 shadow-sm">
      <div className="relative h-14 w-14 shrink-0">
        <svg viewBox="0 0 60 60" className="h-full w-full -rotate-90">
          <circle cx="30" cy="30" r={r} fill="none" stroke="#DCE3EB" strokeWidth="6" />
          <circle
            cx="30"
            cy="30"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${c}`}
            className="transition-[stroke-dasharray] duration-500"
          />
        </svg>
        <span className="tabular-mono absolute inset-0 flex items-center justify-center text-xs font-bold text-atlas-text">
          {clamped.toFixed(1)}
        </span>
      </div>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-semibold text-atlas-text">{label}</p>
        <p className="truncate text-[10px] text-atlas-muted">{subtitle}</p>
        <p className="tabular-mono text-[9.5px] font-medium text-atlas-primary">
          0–100 score
        </p>
      </div>
    </div>
  );
}

function formatDeltaTone(d: CompareMlFeatureDelta): {
  bg: string;
  fg: string;
  digits: number;
} {
  const isInverse = d.feature === "sam" || d.feature === "severity";
  const digits = d.feature === "severity" ? 1 : 3;
  if (d.delta === null || Math.abs(d.delta) < (d.feature === "severity" ? 1.0 : 0.01)) {
    return { bg: "#2457D614", fg: "#2457D6", digits };
  }
  const improved = isInverse ? d.delta < 0 : d.delta > 0;
  return improved
    ? { bg: "#2E7D3216", fg: "#2E7D32", digits }
    : { bg: "#B8323216", fg: "#B83232", digits };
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
  mlResult = null,
  loadingMl = false,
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

  const priorityTone =
    mlResult?.field_priority === "high"
      ? { bg: "#B8323218", fg: "#B83232" }
      : mlResult?.field_priority === "watch"
        ? { bg: "#DD751E18", fg: "#DD751E" }
        : { bg: "#2E7D3218", fg: "#2E7D32" };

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
          {/* Ensemble ML Model Score & Spectral Metrics Card */}
          <section
            aria-label="ML comparison score and metrics"
            className="rounded-3xl border border-atlas-border bg-[linear-gradient(135deg,#FFFFFF_0%,#F2F7FF_100%)] p-4 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-atlas-skySoft text-atlas-primary">
                  <Activity className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-heading text-sm font-semibold text-atlas-text">
                    ML Model Score &amp; Spectral Metrics
                  </h3>
                  <p className="text-[10.5px] text-atlas-muted">
                    Ensemble: Wasserstein EMD (30%) · Jensen–Shannon (30%) · K-S Shift (20%) · Mahalanobis (20%)
                  </p>
                </div>
              </div>
              {mlResult && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor:
                        mlResult.direction === "improving"
                          ? "#2E7D3218"
                          : mlResult.direction === "deteriorating"
                            ? "#B8323218"
                            : "#2457D618",
                      color:
                        mlResult.direction === "improving"
                          ? "#2E7D32"
                          : mlResult.direction === "deteriorating"
                            ? "#B83232"
                            : "#2457D6",
                    }}
                  >
                    {mlResult.verdict_label}
                  </span>
                  {mlResult.field_priority_label && (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: priorityTone.bg,
                        color: priorityTone.fg,
                      }}
                    >
                      {mlResult.field_priority_label}
                    </span>
                  )}
                  <span className="tabular-mono rounded-full bg-white px-2 py-0.5 text-[10px] text-atlas-muted shadow-sm">
                    {mlResult.timing_ms.toFixed(0)} ms
                  </span>
                </div>
              )}
            </div>

            {loadingMl ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-2xl bg-white/80" />
                ))}
              </div>
            ) : mlResult ? (
              <div className="space-y-3">
                {/* Row 1: 4 Primary ML Score Rings */}
                <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                  <MlScoreRing
                    label="Pattern Similarity"
                    subtitle="Ensemble distribution match"
                    score={mlResult.similarity_score_0_100}
                    color="#2E7D32"
                  />
                  <MlScoreRing
                    label={mlResult.different_regions ? "Region Contrast" : "ML Change Score"}
                    subtitle={mlResult.different_regions ? "Cross-region gap" : "Total health shift"}
                    score={mlResult.change_score_0_100}
                    color={
                      mlResult.change_score_0_100 >= 40
                        ? "#B83232"
                        : mlResult.change_score_0_100 >= 20
                          ? "#DD751E"
                          : "#2457D6"
                    }
                  />
                  <MlScoreRing
                    label="Spectral Match"
                    subtitle="4-index cosine alignment"
                    score={mlResult.cosine_similarity_0_100 ?? mlResult.similarity_score_0_100}
                    color="#2457D6"
                  />
                  <MlScoreRing
                    label="Model Confidence"
                    subtitle="Clear sky & sample size"
                    score={mlResult.confidence_score_0_100}
                    color="#2457D6"
                  />
                </div>

                {/* Row 2: Ensemble Distance Sub-Metrics + Visible Spectral Index Deltas */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                  {/* Left: Ensemble Sub-Model Breakdown + ML Health Score Progression */}
                  <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-atlas-border/60 bg-white p-3 shadow-sm lg:col-span-5">
                    <div className="flex items-center justify-between border-b border-atlas-border/60 pb-2">
                      <div>
                        <p className="text-[11px] font-semibold text-atlas-text">
                          Ensemble Distance Metrics
                        </p>
                        <p className="text-[10px] text-atlas-muted">
                          0 = identical · 100 = maximum divergence
                        </p>
                      </div>
                      {mlResult.first_health_score_0_100 !== null &&
                        mlResult.first_health_score_0_100 !== undefined &&
                        mlResult.last_health_score_0_100 !== null &&
                        mlResult.last_health_score_0_100 !== undefined && (
                          <div className="text-right">
                            <p className="text-[9.5px] font-medium text-atlas-muted">
                              Crop Health Score
                            </p>
                            <p className="tabular-mono text-[11px] font-bold text-atlas-text">
                              {mlResult.first_health_score_0_100.toFixed(1)} →{" "}
                              {mlResult.last_health_score_0_100.toFixed(1)}
                              {mlResult.health_score_delta !== null &&
                                mlResult.health_score_delta !== undefined && (
                                  <span
                                    className="ml-1"
                                    style={{
                                      color:
                                        mlResult.health_score_delta >= 1
                                          ? "#2E7D32"
                                          : mlResult.health_score_delta <= -1
                                            ? "#B83232"
                                            : "#2457D6",
                                    }}
                                  >
                                    ({mlResult.health_score_delta > 0 ? "+" : ""}
                                    {mlResult.health_score_delta.toFixed(1)})
                                  </span>
                                )}
                            </p>
                          </div>
                        )}
                    </div>

                    <div className="space-y-2">
                      {[
                        [
                          "Wasserstein EMD (30%)",
                          "Overall stress shift",
                          mlResult.sub_scores.wasserstein_emd_0_100,
                        ],
                        [
                          "Jensen–Shannon (30%)",
                          "Density shape change",
                          mlResult.sub_scores.jensen_shannon_0_100,
                        ],
                        [
                          "Kolmogorov–Smirnov (20%)",
                          "Peak cumulative gap",
                          mlResult.sub_scores.ks_shift_0_100,
                        ],
                        [
                          "Mahalanobis Shift (20%)",
                          "Multi-band Z-shift",
                          mlResult.sub_scores.feature_mahalanobis_0_100,
                        ],
                      ].map(([name, hint, val]) => (
                        <div key={name as string} className="space-y-0.5 text-[10.5px]">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-medium text-atlas-text">
                              {name}{" "}
                              <span className="text-[9.5px] font-normal text-atlas-muted">
                                · {hint}
                              </span>
                            </span>
                            <span className="tabular-mono font-semibold text-atlas-primary">
                              {(val as number).toFixed(1)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                            <div
                              className="h-full rounded-full bg-atlas-primary transition-all duration-500"
                              style={{
                                width: `${Math.max(3, Math.min(100, val as number))}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Right: Spectral & Stress Feature Shifts (Directly Visible) */}
                  <div className="flex flex-col justify-between gap-2 rounded-2xl border border-atlas-border/60 bg-white p-3 shadow-sm lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border/60 pb-2">
                      <div>
                        <p className="text-[11px] font-semibold text-atlas-text">
                          Spectral &amp; Stress Metrics ({mlResult.first_date} → {mlResult.last_date})
                        </p>
                        <p className="text-[10px] text-atlas-muted">
                          Real median values across eligible cloud-free farmland pixels
                        </p>
                      </div>
                      <span className="rounded-full bg-atlas-skySoft px-2.5 py-0.5 text-[10px] font-semibold text-atlas-primary">
                        Top Driver: {mlResult.dominant_driver}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {mlResult.feature_deltas.map((d) => {
                        const tone = formatDeltaTone(d);
                        return (
                          <div
                            key={d.feature}
                            className="flex items-center justify-between gap-2 rounded-xl border border-atlas-border/60 bg-[#F8FAFE] px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-[10.5px] font-semibold text-atlas-text">
                                {d.label}
                              </p>
                              <p className="tabular-mono text-[10px] text-atlas-muted">
                                {d.first_median !== null && d.last_median !== null
                                  ? `${d.first_median.toFixed(tone.digits)} → ${d.last_median.toFixed(tone.digits)}`
                                  : "Not available on both passes"}
                              </p>
                            </div>
                            {d.delta !== null ? (
                              <div className="shrink-0 text-right">
                                <span
                                  className="tabular-mono inline-block rounded-full px-2 py-0.5 text-[10px] font-bold"
                                  style={{ backgroundColor: tone.bg, color: tone.fg }}
                                >
                                  {d.delta > 0 ? "+" : ""}
                                  {d.delta.toFixed(tone.digits)}
                                </span>
                                {d.robust_z_shift !== null && (
                                  <p className="tabular-mono mt-0.5 text-[9.5px] text-atlas-muted">
                                    {d.robust_z_shift.toFixed(2)}σ shift
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-atlas-muted">—</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Row 3: Co-Registered Spot Transition Bar (when overlapping) + Multi-Pass Matrix */}
                {mlResult.transition && mlResult.transition.matched_pixels > 0 && (
                  <div className="rounded-2xl border border-atlas-border/60 bg-white p-3 shadow-sm">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-atlas-text">
                        Spot-by-Spot Farmland Transition (
                        <span className="tabular-mono text-atlas-primary">
                          {mlResult.transition.matched_pixels.toLocaleString()}
                        </span>{" "}
                        matched crop pixels)
                      </span>
                      <span className="tabular-mono text-[10px] text-atlas-muted">
                        Pixel RMSE: {mlResult.transition.rmse_severity_0_100.toFixed(1)} pts · Newly High-Stress:{" "}
                        {mlResult.transition.newly_severe_pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                      <div
                        style={{
                          width: `${mlResult.transition.improved_pct}%`,
                          backgroundColor: "#2E7D32",
                        }}
                        title={`Improved: ${mlResult.transition.improved_pct}%`}
                      />
                      <div
                        style={{
                          width: `${mlResult.transition.stable_pct}%`,
                          backgroundColor: "#2457D6",
                        }}
                        title={`Stable: ${mlResult.transition.stable_pct}%`}
                      />
                      <div
                        style={{
                          width: `${mlResult.transition.worsened_pct}%`,
                          backgroundColor: "#B83232",
                        }}
                        title={`Rising Stress: ${mlResult.transition.worsened_pct}%`}
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-medium">
                      <span className="text-[#2E7D32]">
                        Improved: {mlResult.transition.improved_pct.toFixed(1)}%
                      </span>
                      <span className="text-atlas-primary">
                        Stable (±5 pts): {mlResult.transition.stable_pct.toFixed(1)}%
                      </span>
                      <span className="text-[#B83232]">
                        Rising Stress: {mlResult.transition.worsened_pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                )}

                {mlResult.pairwise_similarity.length >= 3 && (
                  <div className="rounded-2xl border border-atlas-border/60 bg-white p-3 shadow-sm">
                    <p className="mb-2 text-[11px] font-semibold text-atlas-text">
                      Multi-Pass ML Similarity Matrix (0–100)
                    </p>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[10.5px]">
                        <thead>
                          <tr className="border-b border-atlas-border text-atlas-muted">
                            <th className="py-1 pr-2 font-medium">Pass</th>
                            {mlResult.pass_stats.map((ps, idx) => (
                              <th key={ps.scene_id} className="tabular-mono px-2 py-1 font-medium">
                                #{idx + 1} {ps.acquired_at}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-atlas-border/50">
                          {mlResult.pairwise_similarity.map((row, rIdx) => (
                            <tr key={`mtx-${rIdx}`}>
                              <td className="tabular-mono py-1 pr-2 font-semibold text-atlas-text">
                                #{rIdx + 1} {mlResult.pass_stats[rIdx]?.acquired_at ?? ""}
                              </td>
                              {row.map((val, cIdx) => (
                                <td key={`cell-${rIdx}-${cIdx}`} className="px-2 py-1">
                                  <span
                                    className="tabular-mono inline-block rounded-md px-1.5 py-0.5 font-semibold"
                                    style={{
                                      backgroundColor:
                                        rIdx === cIdx
                                          ? "#F1F4F8"
                                          : val >= 85
                                            ? "#2E7D3216"
                                            : val >= 70
                                              ? "#2457D614"
                                              : "#DD751E18",
                                      color:
                                        rIdx === cIdx
                                          ? "#5B6B82"
                                          : val >= 85
                                            ? "#2E7D32"
                                            : val >= 70
                                              ? "#2457D6"
                                              : "#DD751E",
                                    }}
                                  >
                                    {val.toFixed(1)}
                                  </span>
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Actionable ML Field Takeaway + Honest Validation Note */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-atlas-primary/20 bg-white px-3 py-2 text-[11px]">
                  <div className="flex items-start gap-2">
                    <Compass
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-atlas-primary"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-medium text-atlas-text">
                        {mlResult.action_takeaway || mlResult.explanation}
                      </p>
                      {mlResult.action_takeaway && (
                        <p className="text-[10.5px] text-atlas-muted">
                          {mlResult.explanation}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="tabular-mono rounded-full bg-atlas-bg px-2 py-0.5 text-[9.5px] text-atlas-muted">
                    {mlResult.model_version} · {mlResult.validation_status}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-atlas-muted">
                ML comparison score unavailable for these passes.
              </p>
            )}
          </section>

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
              const stressedPct = (item.summary.potential_stress_area_ha / cropHa) * 100;
              const passMl = mlResult?.pass_stats.find(
                (ps) => ps.scene_id === item.scene.scene_id,
              );
              const mlRisk = item.intelligence?.mean_ml_risk_0_100 ?? null;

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
                      <span className="font-medium text-[#2E7D32]">
                        Healthy: {healthyHa.toFixed(1)} ha
                      </span>
                      <span className="font-medium text-[#B83232]">
                        Stressed: {stressedPct.toFixed(0)}% ({item.summary.potential_stress_area_ha.toFixed(1)} ha)
                      </span>
                    </div>
                  </div>

                  {/* Per-Pass ML Score & Spectral Index Strip */}
                  {(passMl || mlRisk !== null) && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-atlas-border/60 pt-2 text-[10px]">
                      {passMl?.health_score_0_100 !== null &&
                        passMl?.health_score_0_100 !== undefined && (
                          <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 font-semibold text-atlas-primary">
                            Health: {passMl.health_score_0_100.toFixed(1)}/100
                          </span>
                        )}
                      {mlRisk !== null && (
                        <span className="tabular-mono rounded-full bg-[#F1F4F8] px-2 py-0.5 font-semibold text-atlas-text">
                          ML Risk: {mlRisk.toFixed(1)}/100
                        </span>
                      )}
                      {passMl?.ndvi_median !== null && passMl?.ndvi_median !== undefined && (
                        <span className="tabular-mono rounded-full bg-[#F8FAFE] px-2 py-0.5 text-atlas-muted">
                          NDVI {passMl.ndvi_median.toFixed(2)}
                        </span>
                      )}
                      {passMl?.ndre_median !== null && passMl?.ndre_median !== undefined && (
                        <span className="tabular-mono rounded-full bg-[#F8FAFE] px-2 py-0.5 text-atlas-muted">
                          NDRE {passMl.ndre_median.toFixed(2)}
                        </span>
                      )}
                      {passMl?.ndmi_median !== null && passMl?.ndmi_median !== undefined && (
                        <span className="tabular-mono rounded-full bg-[#F8FAFE] px-2 py-0.5 text-atlas-muted">
                          NDMI {passMl.ndmi_median.toFixed(2)}
                        </span>
                      )}
                    </div>
                  )}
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
                    <th className="px-3 py-2 font-medium">
                      {first.scene.acquired_at.slice(0, 10)}
                    </th>
                    <th className="px-3 py-2 font-medium">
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
                    <td className="tabular-mono px-3 py-2">
                      {firstCropHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono px-3 py-2">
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
                    <td className="tabular-mono px-3 py-2">
                      {firstHealthyHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono px-3 py-2">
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
                    <td className="tabular-mono px-3 py-2">
                      {firstStressedHa.toFixed(1)} ha ({firstStressPct.toFixed(0)}%)
                    </td>
                    <td className="tabular-mono px-3 py-2">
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
                    <td className="tabular-mono px-3 py-2">
                      {firstSevereHa.toFixed(1)} ha
                    </td>
                    <td className="tabular-mono px-3 py-2">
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
                    <td className="tabular-mono px-3 py-2">
                      {first.summary.usable_coverage_pct.toFixed(0)}%
                    </td>
                    <td className="tabular-mono px-3 py-2">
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
