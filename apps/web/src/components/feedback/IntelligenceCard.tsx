"use client";

import React from "react";
import { Cloud, Layers, MapPin, ShieldAlert, Sparkles } from "lucide-react";
import type {
  FieldClusterZone,
  RiskLevel,
  SceneIntelligenceResponse,
} from "@/lib/api/types";

interface IntelligenceCardProps {
  data: SceneIntelligenceResponse | null;
  loading?: boolean;
  error?: string | null;
  onInspectCluster?: (cluster: FieldClusterZone) => void;
  compact?: boolean;
}

const RISK_META: Record<
  RiskLevel,
  { label: string; color: string; bgClass: string; textClass: string }
> = {
  low: {
    label: "Low Risk",
    color: "#2E7D32",
    bgClass: "bg-[#2E7D32]/10",
    textClass: "text-[#2E7D32]",
  },
  watch: {
    label: "Watch",
    color: "#D6A600",
    bgClass: "bg-[#D6A600]/15",
    textClass: "text-[#9A7400]",
  },
  elevated: {
    label: "Elevated Risk",
    color: "#DD751E",
    bgClass: "bg-[#DD751E]/15",
    textClass: "text-[#B45309]",
  },
  critical: {
    label: "High Risk",
    color: "#B83232",
    bgClass: "bg-[#B83232]/12",
    textClass: "text-[#B83232]",
  },
};

export function IntelligenceCard({
  data,
  loading = false,
  error = null,
  onInspectCluster,
  compact = false,
}: IntelligenceCardProps) {
  if (loading) {
    return (
      <section
        aria-label="Cloud mask and ML field risk"
        className="atlas-card animate-pulse space-y-3 p-4"
      >
        <div className="h-4 w-48 rounded-full bg-atlas-skySoft" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-14 rounded-2xl bg-atlas-skyTint" />
          ))}
        </div>
        <div className="h-24 rounded-2xl bg-atlas-skyTint" />
      </section>
    );
  }

  if (error) {
    return (
      <section
        aria-label="Cloud mask and ML field risk"
        className="atlas-card p-4 text-xs text-atlas-muted"
      >
        Could not compute ML forecast right now: {error}
      </section>
    );
  }

  if (
    !data ||
    !data.cloud_mask ||
    !data.predicted_risk_area_ha ||
    !Array.isArray(data.feature_weights) ||
    !Array.isArray(data.clusters)
  ) {
    return null;
  }

  const cm = data.cloud_mask;
  const totalRiskHa =
    Object.values(data.predicted_risk_area_ha).reduce((a, b) => a + b, 0) || 1;
  const riskOrder: RiskLevel[] = ["low", "watch", "elevated", "critical"];

  return (
    <section
      aria-label="Cloud mask, ML crop risk, and field clusters"
      className="atlas-card atlas-enter space-y-4 p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-atlas-skySoft text-atlas-primary">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <h2 className="font-heading text-sm font-semibold text-atlas-text sm:text-base">
              Cloud Mask &amp; Smart Field Forecast
            </h2>
          </div>
          <p className="text-xs text-atlas-muted">{data.headline}</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-atlas-skySoft px-2.5 py-1 text-[11px] font-medium text-atlas-primary">
          <Cloud className="h-3 w-3" aria-hidden="true" />
          <span>{cm.summary_label}</span>
        </span>
      </div>

      {/* Cloud Mask Breakdown Bar */}
      <div className="atlas-soft-panel space-y-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-atlas-text">
            Sky &amp; Cloud Masking
          </span>
          <span className="text-atlas-muted">
            {cm.clear_sky_pct.toFixed(1)}% clear · {cm.cloud_masked_pct.toFixed(1)}% clouds ·{" "}
            {cm.shadow_masked_pct.toFixed(1)}% shadows
          </span>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white">
          <div
            className="h-full bg-atlas-primary transition-all duration-500"
            style={{ width: `${Math.max(0, Math.min(100, cm.clear_sky_pct))}%` }}
            title={`Clear sky ${cm.clear_sky_pct}%`}
          />
          <div
            className="h-full bg-sky-200 transition-all duration-500"
            style={{ width: `${Math.max(0, Math.min(100, cm.cloud_masked_pct))}%` }}
            title={`Clouds removed ${cm.cloud_masked_pct}%`}
          />
          <div
            className="h-full bg-slate-600 transition-all duration-500"
            style={{ width: `${Math.max(0, Math.min(100, cm.shadow_masked_pct))}%` }}
            title={`Shadows removed ${cm.shadow_masked_pct}%`}
          />
          <div
            className="h-full bg-slate-300 transition-all duration-500"
            style={{ width: `${Math.max(0, Math.min(100, cm.other_excluded_pct))}%` }}
            title={`Other skipped surfaces ${cm.other_excluded_pct}%`}
          />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-atlas-muted">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-atlas-primary" />
            Clear ({cm.clear_sky_pct.toFixed(0)}%)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-200" />
            Clouds ({cm.cloud_masked_pct.toFixed(0)}%)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-slate-600" />
            Shadows ({cm.shadow_masked_pct.toFixed(0)}%)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-slate-300" />
            Soil / Roof / Water ({cm.other_excluded_pct.toFixed(0)}%)
          </span>
        </div>
      </div>

      {/* ML Risk Summary + Top Signals */}
      <div className={`grid grid-cols-1 gap-3 ${compact ? "" : "lg:grid-cols-12"}`}>
        <div className={`atlas-soft-panel space-y-2.5 p-3 ${compact ? "" : "lg:col-span-7"}`}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-atlas-text">
              ML Risk Forecast (Area Breakdown)
            </span>
            {data.mean_ml_risk_0_100 !== null && (
              <span className="tabular-mono font-semibold text-atlas-primary">
                Avg Risk: {data.mean_ml_risk_0_100.toFixed(0)} / 100
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {riskOrder.map((lvl) => {
              const meta = RISK_META[lvl];
              const areaHa = data.predicted_risk_area_ha[lvl] ?? 0;
              const pct = Math.round((areaHa / totalRiskHa) * 100);
              return (
                <div
                  key={lvl}
                  className="rounded-2xl bg-white p-2.5 shadow-sm transition-transform duration-200 hover:-translate-y-0.5"
                >
                  <p className={`text-[10px] font-semibold ${meta.textClass}`}>
                    {meta.label}
                  </p>
                  <p className="tabular-mono mt-0.5 text-sm font-semibold text-atlas-text">
                    {areaHa.toFixed(1)} ha
                  </p>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.max(areaHa > 0 ? 5 : 0, pct)}%`,
                        backgroundColor: meta.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className={`atlas-soft-panel space-y-2 p-3 ${compact ? "" : "lg:col-span-5"}`}>
          <p className="text-[11px] font-semibold text-atlas-text">
            Top Stress Signals
          </p>
          <ul className="space-y-1.5">
            {data.feature_weights.map((fw) => (
              <li key={fw.feature_id} className="space-y-0.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-atlas-text">{fw.label}</span>
                  <span className="tabular-mono text-atlas-primary">
                    {fw.importance_pct.toFixed(0)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                  <div
                    className="h-full rounded-full bg-atlas-primary transition-all duration-500"
                    style={{ width: `${Math.max(4, fw.importance_pct)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Field Clusters */}
      {!compact && data.clusters.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-atlas-text">
              <Layers className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
              <span>Detected Field Zones</span>
              <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-primary">
                {data.clusters.length}
              </span>
            </div>
            <span className="text-[11px] text-atlas-muted">
              Grouped automatically by crop health &amp; location
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {data.clusters.map((cluster) => {
              const meta = RISK_META[cluster.risk_level];
              return (
                <article
                  key={cluster.zone_id}
                  className="flex flex-col justify-between gap-2 rounded-2xl border border-atlas-border/70 bg-white p-3 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-atlas-primary/50"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-atlas-text">
                          #{cluster.rank} {cluster.cluster_label}
                        </p>
                        <p className="tabular-mono text-[10px] text-atlas-muted">
                          {cluster.area_ha.toFixed(1)} ha · Health{" "}
                          {cluster.mean_health_score_0_100.toFixed(0)}/100
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.bgClass} ${meta.textClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>

                    <p className="text-[11px] text-atlas-muted">
                      Main clue: <strong className="text-atlas-text">{cluster.dominant_driver}</strong>
                    </p>
                    <p className="text-[11px] text-atlas-muted">
                      {cluster.recommended_action}
                    </p>
                  </div>

                  <div className="flex items-center justify-between border-t border-atlas-border/50 pt-2">
                    <span className="tabular-mono inline-flex items-center gap-1 text-[10px] text-atlas-muted">
                      <MapPin className="h-3 w-3 text-atlas-primary" aria-hidden="true" />
                      {cluster.centroid_lat.toFixed(3)}N, {cluster.centroid_lon.toFixed(3)}E
                    </span>
                    {onInspectCluster && (
                      <button
                        type="button"
                        onClick={() => onInspectCluster(cluster)}
                        className="rounded-full bg-atlas-skySoft px-2.5 py-1 text-[11px] font-semibold text-atlas-primary transition-colors hover:bg-atlas-primary hover:text-white"
                      >
                        Inspect Zone
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Honest Provisional Footnote */}
      <p className="flex items-start gap-1.5 text-[10px] text-atlas-muted">
        <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-atlas-primary" aria-hidden="true" />
        <span>{data.uncertainty_note}</span>
      </p>
    </section>
  );
}
