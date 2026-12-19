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
  const clearPct = Math.max(0, Math.min(100, cm.clear_sky_pct));
  const donutR = 26;
  const donutC = 2 * Math.PI * donutR;
  const clearDash = (clearPct / 100) * donutC;

  return (
    <section
      aria-label="Cloud mask, ML crop risk, and field clusters"
      className="atlas-card atlas-enter space-y-3 p-4 text-xs"
    >
      {/* Clean Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-atlas-skySoft text-atlas-primary">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <h2 className="font-heading text-sm font-semibold text-atlas-text">
            Cloud Mask &amp; Smart Field Forecast
          </h2>
        </div>
        <div className="flex items-center gap-1.5">
          {data.mean_ml_risk_0_100 !== null && (
            <span className="tabular-mono rounded-full bg-atlas-bg px-2.5 py-0.5 text-[10px] font-semibold text-atlas-text">
              Risk {data.mean_ml_risk_0_100.toFixed(0)}/100
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-full bg-atlas-skySoft px-2.5 py-0.5 text-[10px] font-semibold text-atlas-primary">
            <Cloud className="h-3 w-3" aria-hidden="true" />
            <span>{cm.summary_label}</span>
          </span>
        </div>
      </div>

      {/* Visual 2-Column Row: Sky Donut + Risk Bar */}
      <div className={`grid grid-cols-1 gap-3 ${compact ? "" : "md:grid-cols-2"}`}>
        {/* Cloud Mask Donut */}
        <div className="atlas-soft-panel flex items-center gap-3.5 p-3">
          <div className="relative h-16 w-16 shrink-0" aria-hidden="true">
            <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
              <circle
                cx="32"
                cy="32"
                r={donutR}
                fill="none"
                stroke="#CBD5E1"
                strokeWidth="7"
              />
              <circle
                cx="32"
                cy="32"
                r={donutR}
                fill="none"
                stroke="#2457D6"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={`${clearDash} ${donutC}`}
                className="transition-[stroke-dasharray] duration-500"
              />
            </svg>
            <span className="tabular-mono absolute inset-0 flex flex-col items-center justify-center leading-none">
              <span className="text-xs font-bold text-atlas-text">
                {clearPct.toFixed(0)}%
              </span>
              <span className="text-[8px] text-atlas-muted">clear</span>
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-[11px] font-semibold text-atlas-text">
              Sky &amp; Cloud Cover
            </p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px] text-atlas-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-atlas-primary" />
                Clear <strong className="tabular-mono text-atlas-text">{cm.clear_sky_pct.toFixed(0)}%</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-sky-300" />
                Cloud <strong className="tabular-mono text-atlas-text">{cm.cloud_masked_pct.toFixed(0)}%</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-slate-600" />
                Shadow <strong className="tabular-mono text-atlas-text">{cm.shadow_masked_pct.toFixed(0)}%</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-slate-300" />
                Other <strong className="tabular-mono text-atlas-text">{cm.other_excluded_pct.toFixed(0)}%</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Visual Stacked Risk Bar */}
        <div className="atlas-soft-panel flex flex-col justify-center gap-2 p-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-atlas-text">Field Risk Forecast</span>
            <span className="tabular-mono text-[10px] text-atlas-muted">
              {totalRiskHa.toFixed(0)} ha total
            </span>
          </div>

          <div className="flex h-3 w-full overflow-hidden rounded-full bg-white">
            {riskOrder.map((lvl) => {
              const areaHa = data.predicted_risk_area_ha[lvl] ?? 0;
              const pct = (areaHa / totalRiskHa) * 100;
              if (pct <= 0) return null;
              return (
                <div
                  key={lvl}
                  title={`${RISK_META[lvl].label}: ${areaHa.toFixed(1)} ha (${pct.toFixed(0)}%)`}
                  className="h-full transition-all duration-500"
                  style={{ width: `${pct}%`, backgroundColor: RISK_META[lvl].color }}
                />
              );
            })}
          </div>

          <div className="grid grid-cols-4 gap-1 text-center">
            {riskOrder.map((lvl) => {
              const meta = RISK_META[lvl];
              const areaHa = data.predicted_risk_area_ha[lvl] ?? 0;
              return (
                <div key={lvl} className="rounded-xl bg-white/85 px-1 py-1">
                  <p className={`text-[9.5px] font-semibold ${meta.textClass}`}>
                    {lvl === "elevated" ? "Elevated" : meta.label.replace(" Risk", "")}
                  </p>
                  <p className="tabular-mono text-[10.5px] font-bold text-atlas-text">
                    {areaHa.toFixed(0)} ha
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Compact Zone List (slim 1-line rows) */}
      {!compact && data.clusters.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-atlas-text">
            <Layers className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
            <span>Priority Zones</span>
            <span className="tabular-mono rounded-full bg-atlas-skySoft px-1.5 py-0.5 text-[9.5px] text-atlas-primary">
              {data.clusters.length}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
            {data.clusters.slice(0, 4).map((cluster) => {
              const meta = RISK_META[cluster.risk_level];
              return (
                <div
                  key={cluster.zone_id}
                  className="flex items-center justify-between gap-2 rounded-2xl bg-atlas-bg/50 px-3 py-2 transition-colors hover:bg-atlas-skyTint"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-semibold text-atlas-text">
                      #{cluster.rank} {cluster.cluster_label}
                    </p>
                    <p className="tabular-mono flex items-center gap-1 text-[10px] text-atlas-muted">
                      <MapPin className="h-2.5 w-2.5 text-atlas-primary" aria-hidden="true" />
                      {cluster.area_ha.toFixed(1)} ha · Health {cluster.mean_health_score_0_100.toFixed(0)}/100
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${meta.bgClass} ${meta.textClass}`}>
                      {meta.label.replace(" Risk", "")}
                    </span>
                    {onInspectCluster && (
                      <button
                        type="button"
                        onClick={() => onInspectCluster(cluster)}
                        className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-atlas-primary shadow-sm transition-colors hover:bg-atlas-primary hover:text-white"
                      >
                        Inspect
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Details tucked away */}
      <details className="text-[10.5px] text-atlas-muted">
        <summary className="cursor-pointer font-medium text-atlas-primary">
          Show model signals &amp; note
        </summary>
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-2">
            {data.feature_weights.map((fw) => (
              <span
                key={fw.feature_id}
                className="tabular-mono rounded-full bg-atlas-bg px-2.5 py-0.5 text-[10px] text-atlas-text"
              >
                {fw.label}: {fw.importance_pct.toFixed(0)}%
              </span>
            ))}
          </div>
          <p className="flex items-start gap-1.5 text-[10px]">
            <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-atlas-primary" aria-hidden="true" />
            <span>{data.uncertainty_note}</span>
          </p>
        </div>
      </details>
    </section>
  );
}
