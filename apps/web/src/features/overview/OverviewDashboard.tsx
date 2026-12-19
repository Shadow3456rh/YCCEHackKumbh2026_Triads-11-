"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Download,
  MapPin,
  Minus,
  ShieldCheck,
  Sprout,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { AtlasMap, type ViewportState } from "@/components/maps/AtlasMap";
import { MapCompareView } from "@/components/maps/MapCompareView";
import { MapLegend } from "@/components/maps/MapLegend";
import {
  exportDistrictReport,
  generateDistrictReport,
  isNoOverlapError,
  resolveReportAoi,
  type DistrictReportResponse,
} from "@/lib/api/reports";
import { queryPixel } from "@/lib/api/runtime";
import type { TemporalPixelObservation } from "@/lib/api/types";
import {
  formatIndicatorPlain,
  formatSceneOptionLabel,
  formatSensorName,
  SEVERITY_COLORS,
  severityLabel,
  sortScenesForUi,
  TILE_LAYERS,
} from "@/lib/formatters";
import {
  REGION_CONTEXT_OPTIONS,
  useAtlas,
} from "@/lib/state/atlas-context";

/* ── Compact SVG Health Distribution Donut ─────────────────────────────── */
function HealthDistributionDonut({
  rows,
  totalHa,
}: {
  rows: Array<{ key: string; label: string; areaHa: number; pct: number; color: string }>;
  totalHa: number;
}) {
  const size = 168;
  const r = 62;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="relative mx-auto h-44 w-44 shrink-0">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-full w-full -rotate-90"
        role="img"
        aria-label="Crop health distribution donut chart"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#E6ECF2"
          strokeWidth="18"
        />
        {rows.map((row) => {
          if (row.pct <= 0) return null;
          const dash = (row.pct / 100) * c;
          const seg = (
            <circle
              key={row.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={row.color}
              strokeWidth="18"
              strokeDasharray={`${dash} ${c}`}
              strokeDashoffset={-offset}
              className="transition-[stroke-dasharray,stroke-dashoffset] duration-500 ease-out"
            />
          );
          offset += dash;
          return seg;
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="tabular-mono font-heading text-xl font-bold text-atlas-text">
          {totalHa > 0 ? totalHa.toFixed(0) : "0"}
        </span>
        <span className="text-[10px] font-medium uppercase tracking-wider text-atlas-muted">
          ha analysed
        </span>
      </div>
    </div>
  );
}

/* ── Real Multi-Date Crop Health Line Chart ─────────────────────────────── */
function CropHealthTrendChart({
  points,
  isLandsat,
}: {
  points: TemporalPixelObservation[];
  isLandsat: boolean;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 520;
  const h = 190;
  const m = { top: 18, right: 16, bottom: 28, left: 38 };
  const iw = w - m.left - m.right;
  const ih = h - m.top - m.bottom;

  const valid = points.filter(
    (p) => p.valid_observation && (p.ndvi !== null || p.ndre !== null || p.ndmi !== null),
  );

  if (valid.length < 2) {
    return (
      <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-atlas-border bg-atlas-bg/40 px-4 text-center text-xs text-atlas-muted">
        <p className="font-medium text-atlas-text">
          {valid.length === 1
            ? `1 valid observation recorded (${valid[0].acquired_at.slice(0, 10)})`
            : "No multi-date history available yet"}
        </p>
        <p className="mt-1 max-w-sm text-[11px]">
          Download at least 2 co-registered dates for this region in Data Explorer to view the real multi-date trend.
        </p>
      </div>
    );
  }

  const allVals = valid.flatMap((p) =>
    [p.ndvi, isLandsat ? null : p.ndre, p.ndmi].filter(
      (v): v is number => v !== null && Number.isFinite(v),
    ),
  );
  const minV = Math.max(-0.5, Math.floor((Math.min(...allVals) - 0.05) * 10) / 10);
  const maxV = Math.min(1.0, Math.ceil((Math.max(...allVals) + 0.05) * 10) / 10);
  const span = Math.max(0.1, maxV - minV);

  const xAt = (i: number) => m.left + (i / Math.max(1, valid.length - 1)) * iw;
  const yAt = (v: number) => m.top + ih - ((v - minV) / span) * ih;

  const buildPath = (key: "ndvi" | "ndre" | "ndmi") =>
    valid
      .map((p, i) => {
        const val = p[key];
        if (val === null || !Number.isFinite(val)) return null;
        return `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(val).toFixed(1)}`;
      })
      .filter(Boolean)
      .join(" ");

  const series: Array<{ key: "ndvi" | "ndre" | "ndmi"; label: string; color: string }> = [
    { key: "ndvi", label: "Crop Greenness", color: "#2E7D32" },
    ...(isLandsat
      ? []
      : [{ key: "ndre" as const, label: "Leaf Chlorophyll", color: "#2457D6" }]),
    { key: "ndmi", label: "Crop Moisture", color: "#0284C7" },
  ];

  const hovered = hoverIdx !== null ? valid[hoverIdx] : null;
  const yTicks = [minV, (minV + maxV) / 2, maxV];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-3 text-atlas-muted">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: s.color }}
              />
              {s.label}
            </span>
          ))}
        </div>
        {hovered && (
          <span className="tabular-mono rounded-full bg-atlas-bg px-2 py-0.5 text-[10px] text-atlas-text">
            {hovered.acquired_at.slice(0, 10)} · Green {hovered.ndvi?.toFixed(2) ?? "—"}
            {!isLandsat ? ` · Leaf ${hovered.ndre?.toFixed(2) ?? "—"}` : ""} · Moist{" "}
            {hovered.ndmi?.toFixed(2) ?? "—"}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-auto w-full select-none overflow-visible"
        role="img"
        aria-label="Multi-date crop health trend chart"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {yTicks.map((t) => (
          <g key={`yt-${t.toFixed(2)}`}>
            <line
              x1={m.left}
              x2={w - m.right}
              y1={yAt(t)}
              y2={yAt(t)}
              stroke="#DCE3EB"
              strokeDasharray="3 3"
            />
            <text
              x={m.left - 6}
              y={yAt(t) + 3}
              textAnchor="end"
              className="fill-[#526174] font-mono text-[9px]"
            >
              {t.toFixed(2)}
            </text>
          </g>
        ))}

        {series.map((s) => {
          const d = buildPath(s.key);
          if (!d) return null;
          return (
            <g key={s.key}>
              <path
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {valid.map((pt, i) => {
                const v = pt[s.key];
                if (v === null) return null;
                return (
                  <circle
                    key={`${s.key}-${i}`}
                    cx={xAt(i)}
                    cy={yAt(v)}
                    r={hoverIdx === i ? 4.2 : 3}
                    fill={s.color}
                    stroke="#FFFFFF"
                    strokeWidth={1.2}
                  />
                );
              })}
            </g>
          );
        })}

        {valid.map((pt, i) => (
          <g key={`dt-${pt.scene_id}`}>
            <text
              x={xAt(i)}
              y={h - 8}
              textAnchor={
                i === 0 ? "start" : i === valid.length - 1 ? "end" : "middle"
              }
              className="fill-[#526174] font-mono text-[9px]"
            >
              {pt.acquired_at.slice(5, 10)}
            </text>
            <rect
              x={xAt(i) - Math.max(18, iw / valid.length / 2)}
              y={m.top}
              width={Math.max(36, iw / valid.length)}
              height={ih}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

/* ── Main Overview Dashboard ────────────────────────────────────────────── */
export function OverviewDashboard() {
  const router = useRouter();
  const {
    regionId,
    setRegionId,
    selectedRegion,
    setCustomRegion,
    selectedSensor,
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
    summary,
  } = useAtlas();

  const sortedScenes = useMemo(() => sortScenesForUi(scenes), [scenes]);
  const filteredScenes = useMemo(
    () => sortedScenes.filter((scene) => scene.sensor === selectedSensor),
    [sortedScenes, selectedSensor],
  );

  const [report, setReport] = useState<DistrictReportResponse | null>(null);
  const [trendObs, setTrendObs] = useState<TemporalPixelObservation[]>([]);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [comparePrevOpen, setComparePrevOpen] = useState(false);
  const [syncViewport, setSyncViewport] = useState<ViewportState | null>(null);

  // Default Overview map to spectral stress heatmap when switching onto `/`
  useEffect(() => {
    if (activeLayer !== "stress" && activeLayer !== "rgb" && activeLayer !== "ndvi" && activeLayer !== "quality") {
      setActiveLayer("stress");
    }
  }, [activeLayer, setActiveLayer]);

  // Fetch exact report aggregations + exclusion breakdown + temporal delta
  useEffect(() => {
    if (!selectedSceneId || !selectedScene?.is_prepared) {
      setReport(null);
      setTrendObs([]);
      return;
    }

    const controller = new AbortController();
    const resolved = resolveReportAoi(selectedRegion, selectedScene);

    const loadOverviewData = async () => {
      let rep: DistrictReportResponse;
      try {
        rep = await generateDistrictReport(
          {
            scene_id: selectedSceneId,
            aoi: resolved.aoi,
            scope_type: "user_aoi",
            scope_name: resolved.scopeName,
            top_k_zones: 5,
            use_llm_wording: false,
          },
          controller.signal,
        );
      } catch (err) {
        if (!controller.signal.aborted && resolved.aoi !== null && isNoOverlapError(err)) {
          rep = await generateDistrictReport(
            {
              scene_id: selectedSceneId,
              aoi: null,
              scope_type: "user_aoi",
              scope_name: `Satellite Image (${selectedScene.acquired_at.slice(0, 10)})`,
              top_k_zones: 5,
              use_llm_wording: false,
            },
            controller.signal,
          );
        } else {
          throw err;
        }
      }

      if (!controller.signal.aborted) {
        setReport(rep);
      }

      // Query real multi-date history at the first priority spot (or AOI center)
      const [minLon, minLat, maxLon, maxLat] = rep.aoi_bbox_wgs84;
      const sampleLon = rep.priority_zones[0]?.centroid_lon ?? (minLon + maxLon) / 2;
      const sampleLat = rep.priority_zones[0]?.centroid_lat ?? (minLat + maxLat) / 2;
      try {
        const px = await queryPixel(
          {
            scene_id: selectedSceneId,
            lon: sampleLon,
            lat: sampleLat,
            include_history: true,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setTrendObs(px.temporal_observations ?? []);
        }
      } catch {
        if (!controller.signal.aborted) {
          setTrendObs([]);
        }
      }
    };

    void loadOverviewData().catch(() => {
      if (!controller.signal.aborted) {
        setReport(null);
      }
    });

    return () => controller.abort();
  }, [selectedSceneId, selectedScene, selectedRegion]);

  // Previous co-registered observation if available
  const previousScene = useMemo(() => {
    if (!report?.temporal_delta?.baseline_scene_id) return null;
    return (
      filteredScenes.find((s) => s.scene_id === report.temporal_delta?.baseline_scene_id) ??
      null
    );
  }, [filteredScenes, report]);

  const handleDownloadReport = useCallback(async () => {
    if (!selectedSceneId || !selectedScene?.is_prepared || exportingPdf) return;
    setExportingPdf(true);
    try {
      const resolved = resolveReportAoi(selectedRegion, selectedScene);
      const baseReq = {
        scene_id: selectedSceneId,
        aoi: resolved.aoi,
        scope_type: "user_aoi" as const,
        scope_name: resolved.scopeName,
        top_k_zones: 5,
        use_llm_wording: false,
      };
      let exported: { blob: Blob; filename: string };
      try {
        exported = await exportDistrictReport(baseReq, "pdf");
      } catch (err) {
        if (baseReq.aoi !== null && isNoOverlapError(err)) {
          exported = await exportDistrictReport(
            {
              ...baseReq,
              aoi: null,
              scope_name: `Satellite Image (${selectedScene.acquired_at.slice(0, 10)})`,
            },
            "pdf",
          );
        } else {
          throw err;
        }
      }
      const url = URL.createObjectURL(exported.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = exported.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Quiet fallback; user can open District Reports for full diagnostics.
    } finally {
      setExportingPdf(false);
    }
  }, [selectedSceneId, selectedScene, selectedRegion, exportingPdf]);

  // Derived real metrics (never mocked)
  const ab = report?.area_breakdown ?? null;
  const eligiblePx = summary?.eligible_pixels ?? ab?.eligible_pixels ?? 0;
  const healthyCount =
    summary?.severity_counts?.healthy ?? report?.severity_counts?.healthy ?? 0;
  const mildCount =
    summary?.severity_counts?.mild ?? report?.severity_counts?.mild ?? 0;
  const modCount =
    summary?.severity_counts?.moderate ?? report?.severity_counts?.moderate ?? 0;
  const severeCount =
    summary?.severity_counts?.severe ?? report?.severity_counts?.severe ?? 0;

  const healthyPct = eligiblePx > 0 ? (healthyCount / eligiblePx) * 100 : 0;
  const hasAnalysis = Boolean(summary || ab);

  const delta = report?.temporal_delta ?? null;
  const stressDeltaTxt =
    delta && delta.mean_delta_severity_0_100 !== null
      ? `${delta.mean_delta_severity_0_100 > 0 ? "+" : ""}${delta.mean_delta_severity_0_100.toFixed(1)} pts vs ${delta.baseline_acquired_at.slice(5, 10)}`
      : null;

  const distributionRows = useMemo(() => {
    const denom = Math.max(1, eligiblePx);
    return [
      {
        key: "healthy",
        label: "Healthy",
        areaHa: ab?.healthy_area_ha ?? (summary ? summary.analyzed_area_ha * (healthyCount / denom) : 0),
        pct: eligiblePx > 0 ? (healthyCount / denom) * 100 : 0,
        color: SEVERITY_COLORS.healthy,
      },
      {
        key: "mild_stress",
        label: "Mild Stress",
        areaHa: ab?.mild_stress_area_ha ?? (summary ? summary.analyzed_area_ha * (mildCount / denom) : 0),
        pct: eligiblePx > 0 ? (mildCount / denom) * 100 : 0,
        color: SEVERITY_COLORS.mild_stress,
      },
      {
        key: "moderate_stress",
        label: "Moderate Stress",
        areaHa: ab?.moderate_stress_area_ha ?? (summary ? summary.analyzed_area_ha * (modCount / denom) : 0),
        pct: eligiblePx > 0 ? (modCount / denom) * 100 : 0,
        color: SEVERITY_COLORS.moderate_stress,
      },
      {
        key: "severe_stress",
        label: "High Stress",
        areaHa: ab?.severe_stress_area_ha ?? summary?.severe_stress_area_ha ?? 0,
        pct: eligiblePx > 0 ? (severeCount / denom) * 100 : 0,
        color: SEVERITY_COLORS.severe_stress,
      },
    ];
  }, [ab, summary, eligiblePx, healthyCount, mildCount, modCount, severeCount]);

  // Analysis Reliability buckets strictly from actual backend counts
  const reliabilityBuckets = useMemo(() => {
    const reasons = report?.exclusion_reason_counts ?? {};
    const validCrop = ab?.eligible_pixels ?? summary?.eligible_pixels ?? 0;
    const cloudShadow =
      (reasons.CLOUD_MASKED ?? 0) + (reasons.CLOUD_OR_CAST_SHADOW ?? 0);
    const water = reasons.WATER_BODY_EXCLUDED ?? 0;
    const roofSoil =
      (reasons.BRIGHT_ROOF_OR_IMPERVIOUS ?? 0) +
      (reasons.BARE_SOIL_OR_FALLOW ?? 0);
    const invalid =
      (reasons.INSUFFICIENT_VALID_BANDS ?? 0) +
      (reasons.NODATA_OR_DEFECTIVE ?? 0) +
      (reasons.EMIT_QUALITY_FLAGGED ?? 0);
    const total = Math.max(1, validCrop + cloudShadow + water + roofSoil + invalid);
    const rawItems = [
      { key: "crop", label: "Valid farmland analysed", count: validCrop, color: "#2E7D32" },
      { key: "cloud", label: "Clouds & shadows excluded", count: cloudShadow, color: "#64748B" },
      { key: "water", label: "Water excluded", count: water, color: "#0284C7" },
      { key: "soil", label: "Buildings & bare soil excluded", count: roofSoil, color: "#D6A600" },
      { key: "invalid", label: "Invalid observations excluded", count: invalid, color: "#CBD5E1" },
    ];
    return {
      total,
      usablePct:
        ab?.usable_coverage_pct_of_observed ?? summary?.usable_coverage_pct ?? 0,
      items: rawItems.map((it) => ({
        ...it,
        pct: (it.count / total) * 100,
      })),
    };
  }, [report, ab, summary]);

  // Trend status label from real delta
  const trendStatus = useMemo(() => {
    const d = delta?.mean_delta_severity_0_100;
    if (d === null || d === undefined) return null;
    if (d <= -3) return { label: "Improving", color: "#2E7D32", icon: TrendingUp };
    if (d >= 3) return { label: "Declining", color: "#B83232", icon: TrendingDown };
    return { label: "Stable", color: "#2457D6", icon: Minus };
  }, [delta]);

  const handleMapClick = useCallback(
    (lon: number, lat: number) => {
      setSelectedPixel({ lon, lat });
      router.push("/microscope");
    },
    [setSelectedPixel, router],
  );

  const impactCards = [
    {
      id: "total-farmland",
      label: "Total Farmland Analysed",
      value: summary
        ? summary.analyzed_area_ha.toFixed(1)
        : ab
          ? ab.analyzed_agricultural_area_ha.toFixed(1)
          : "Not analyzed",
      unit: "ha",
      sub: hasAnalysis
        ? `${eligiblePx.toLocaleString()} valid crop pixels`
        : "Select a ready satellite image",
      icon: Sprout,
      accent: "#2457D6",
    },
    {
      id: "healthy-farmland",
      label: "Healthy Farmland",
      value: hasAnalysis ? healthyPct.toFixed(1) : "Not analyzed",
      unit: "%",
      sub: hasAnalysis
        ? `${(ab?.healthy_area_ha ?? (summary ? summary.analyzed_area_ha * (healthyPct / 100) : 0)).toFixed(1)} ha healthy`
        : "Waiting for observation",
      icon: ShieldCheck,
      accent: "#2E7D32",
    },
    {
      id: "crops-under-stress",
      label: "Crops Under Stress",
      value: summary
        ? summary.potential_stress_area_ha.toFixed(1)
        : ab
          ? ab.total_potential_stress_area_ha.toFixed(1)
          : "Not analyzed",
      unit: "ha",
      sub: stressDeltaTxt ?? (hasAnalysis ? "Mild, moderate & high stress" : "Select a ready satellite image"),
      icon: AlertTriangle,
      accent: "#DD751E",
    },
    {
      id: "priority-inspection",
      label: "Priority Inspection Area",
      value: summary
        ? summary.severe_stress_area_ha.toFixed(1)
        : ab
          ? ab.severe_stress_area_ha.toFixed(1)
          : "Not analyzed",
      unit: "ha",
      sub: hasAnalysis ? "High-stress zones to check first" : "Select a ready satellite image",
      icon: MapPin,
      accent: "#B83232",
    },
  ];

  return (
    <div key={selectedSensor} className="atlas-enter space-y-4">
      {/* 1. HEADER */}
      <section
        aria-label="Crop health overview controls"
        className="flex flex-wrap items-center justify-between gap-2.5 rounded-atlas border border-atlas-border bg-atlas-surface px-4 py-3"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="font-heading text-lg font-semibold text-atlas-text">
            Crop Health Overview
          </h2>

          <label className="sr-only" htmlFor="overview-region-select">
            Region
          </label>
          <select
            id="overview-region-select"
            value={regionId}
            onChange={(e) => setRegionId(e.target.value)}
            className="h-8 max-w-[210px] rounded-md border border-atlas-border bg-atlas-bg px-2.5 text-xs font-medium text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
          >
            {REGION_CONTEXT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <span className="inline-flex h-8 items-center rounded-md border border-atlas-border bg-atlas-bg px-2.5 text-xs font-semibold text-atlas-primary">
            {formatSensorName(selectedSensor)}
          </span>

          <label className="sr-only" htmlFor="overview-scene-select">
            Observation date
          </label>
          <select
            id="overview-scene-select"
            value={selectedSceneId ?? ""}
            onChange={(e) => selectScene(e.target.value || null)}
            className="h-8 max-w-[230px] rounded-md border border-atlas-border bg-atlas-bg px-2.5 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
          >
            <option value="">No image selected ({filteredScenes.length})</option>
            {filteredScenes.map((scene) => (
              <option key={scene.scene_id} value={scene.scene_id}>
                {formatSceneOptionLabel(scene)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!previousScene}
            onClick={() => setComparePrevOpen((v) => !v)}
            title={
              previousScene
                ? `Compare with ${previousScene.acquired_at.slice(0, 10)}`
                : "Needs a previous co-registered observation"
            }
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors ${
              comparePrevOpen && previousScene
                ? "border-atlas-primary bg-atlas-primary text-white"
                : "border-atlas-border bg-atlas-surface text-atlas-text hover:bg-atlas-bg disabled:opacity-50"
            }`}
          >
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {comparePrevOpen && previousScene ? "Hide Comparison" : "Compare Previous"}
            </span>
          </button>

          <button
            type="button"
            disabled={!selectedScene?.is_prepared || exportingPdf}
            onClick={() => void handleDownloadReport()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-atlas-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-atlas-primary/90 disabled:bg-atlas-border disabled:text-atlas-muted disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{exportingPdf ? "Exporting…" : "Download Report"}</span>
          </button>
        </div>
      </section>

      {/* 2. IMPACT METRICS — FOUR HORIZONTAL CARDS */}
      <section
        aria-label="Key agricultural impact metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        {impactCards.map((card) => {
          const Icon = card.icon;
          const isNumeric = card.value !== "Not analyzed";
          return (
            <div
              key={card.id}
              className="rounded-atlas border border-atlas-border bg-atlas-surface p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-atlas-muted">{card.label}</p>
                <span
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md"
                  style={{ backgroundColor: `${card.accent}14`, color: card.accent }}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span
                  className={`font-heading font-bold tracking-tight text-atlas-text ${
                    isNumeric ? "tabular-mono text-2xl" : "text-lg"
                  }`}
                >
                  {card.value}
                </span>
                {isNumeric && (
                  <span className="tabular-mono text-xs font-medium text-atlas-muted">
                    {card.unit}
                  </span>
                )}
              </div>
              <p className="tabular-mono mt-1 truncate text-[11px] text-atlas-muted">
                {card.sub}
              </p>
            </div>
          );
        })}
      </section>

      {tileMetadataError && selectedSceneId && (
        <StatusBanner
          title="Image not ready"
          detail={tileMetadataError}
          action={<SceneRecoveryActions />}
        />
      )}

      {/* 3. MAIN VISUAL SECTION — 70 / 30 EQUAL-HEIGHT LAYOUT */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-10">
        {/* LEFT (70%) — Interactive Crop Health Map */}
        <section
          aria-label="Interactive crop health map"
          className="flex flex-col justify-between gap-2.5 rounded-atlas border border-atlas-border bg-atlas-surface p-3.5 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-heading text-sm font-semibold text-atlas-text">
              Interactive Crop Health Map
            </h3>
            <div
              role="group"
              aria-label="Overview map layer"
              className="inline-flex rounded-md border border-atlas-border bg-atlas-bg p-0.5 text-[11px]"
            >
              {TILE_LAYERS.map((layer) => {
                const active = activeLayer === layer.id;
                return (
                  <button
                    key={layer.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveLayer(layer.id)}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      active
                        ? "bg-atlas-primary text-white"
                        : "text-atlas-muted hover:text-atlas-text"
                    }`}
                  >
                    {layer.label}
                  </button>
                );
              })}
            </div>
          </div>

          <MapCompareView
            sceneId={selectedSceneId}
            tileMetadata={tileMetadata}
            compareLayer={activeLayer}
            loadingOverlay={loadingTileMetadata}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={selectedRegion?.bbox ?? null}
            selectedPixel={selectedPixel}
            onPixelClick={handleMapClick}
            onLocationSelect={(loc) => {
              setCustomRegion({
                id: "custom-selected-area",
                label: loc.label,
                stateName: loc.stateName,
                bboxLabel: `${loc.bbox[0].toFixed(2)}°E–${loc.bbox[2].toFixed(2)}°E`,
                bbox: loc.bbox,
              });
            }}
          />

          <MapLegend layer={activeLayer} metadata={tileMetadata} />
        </section>

        {/* RIGHT (30%) — Crop Health Distribution */}
        <section
          aria-label="Crop health distribution"
          className="flex flex-col justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface p-4 lg:col-span-3"
        >
          <div>
            <h3 className="font-heading text-sm font-semibold text-atlas-text">
              Crop Health Distribution
            </h3>
            <p className="mt-0.5 text-[11px] text-atlas-muted">
              {selectedScene?.acquired_at
                ? `Pass ${selectedScene.acquired_at.slice(0, 10)}`
                : "No observation selected"}
            </p>
          </div>

          {hasAnalysis ? (
            <>
              <HealthDistributionDonut
                rows={distributionRows}
                totalHa={ab?.analyzed_agricultural_area_ha ?? summary?.analyzed_area_ha ?? 0}
              />

              <ul className="space-y-2 text-xs">
                {distributionRows.map((row) => (
                  <li key={row.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-medium text-atlas-text">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: row.color }}
                        />
                        {row.label}
                      </span>
                      <span className="tabular-mono text-[11px] text-atlas-muted">
                        <strong className="text-atlas-text">{row.pct.toFixed(1)}%</strong>{" "}
                        · {row.areaHa.toFixed(1)} ha
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.min(100, row.pct)}%`,
                          backgroundColor: row.color,
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>

              <p className="rounded-md border border-atlas-border bg-atlas-bg/60 px-3 py-2 text-[11px] leading-snug text-atlas-muted">
                {healthyPct >= 70
                  ? "Most analysed farmland is showing healthy spectral signatures."
                  : healthyPct >= 40
                    ? "Mixed crop health detected — prioritize flagged zones below."
                    : "Elevated stress signal across a large share of analysed farmland."}
              </p>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-atlas-border bg-atlas-bg/40 p-4 text-center text-xs text-atlas-muted">
              Select a ready satellite image to view the health distribution.
            </div>
          )}

          <Link
            href="/reports"
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-atlas-primary bg-atlas-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-atlas-primary/90"
          >
            <span>View Detailed Report</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </section>
      </div>

      {/* Optional Before / After Date Comparison Strip */}
      {comparePrevOpen && previousScene && selectedScene && (
        <section
          aria-label="Before and after date comparison"
          className="rounded-atlas border border-atlas-border bg-atlas-surface p-3.5"
        >
          <div className="mb-2 flex items-center justify-between text-xs">
            <h3 className="font-heading text-sm font-semibold text-atlas-text">
              Previous vs Current Pass · {previousScene.acquired_at.slice(0, 10)} →{" "}
              {selectedScene.acquired_at.slice(0, 10)}
            </h3>
            {delta && (
              <span className="tabular-mono text-atlas-muted">
                {delta.days_between} days · {delta.common_eligible_pixels.toLocaleString()} matched px
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-atlas-muted">
                Previous ({previousScene.acquired_at.slice(0, 10)})
              </p>
              <AtlasMap
                sceneId={previousScene.scene_id}
                tileMetadata={null}
                layer="stress"
                aoiBbox={selectedRegion?.bbox ?? null}
                heightClass="h-[220px]"
                viewport={syncViewport}
                onViewportChange={setSyncViewport}
                compact
                hideFooter
              />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-atlas-primary">
                Current ({selectedScene.acquired_at.slice(0, 10)})
              </p>
              <AtlasMap
                sceneId={selectedSceneId}
                tileMetadata={tileMetadata}
                layer="stress"
                aoiBbox={selectedRegion?.bbox ?? null}
                heightClass="h-[220px]"
                viewport={syncViewport}
                onViewportChange={setSyncViewport}
                compact
                hideFooter
              />
            </div>
          </div>
        </section>
      )}

      {/* 4. SCIENTIFIC IMPACT SECTION — TWO EQUAL CARDS */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* LEFT — Early Stress Detection */}
        <section
          aria-label="Early stress detection comparison"
          className="flex flex-col justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Early Stress Detection
              </h3>
              <p className="mt-0.5 text-[11px] text-atlas-muted">
                Satellite measurements can reveal signs of crop stress before visible damage appears.
              </p>
            </div>
            <span className="tabular-mono rounded border border-atlas-border bg-atlas-bg px-2 py-0.5 text-[10px] text-atlas-muted">
              Lead time: unvalidated
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-atlas-muted">
                Normal Satellite View
              </p>
              <AtlasMap
                sceneId={selectedSceneId}
                tileMetadata={tileMetadata}
                layer="rgb"
                aoiBbox={selectedRegion?.bbox ?? null}
                heightClass="h-[200px]"
                viewport={syncViewport}
                onViewportChange={setSyncViewport}
                compact
                hideFooter
              />
            </div>
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-atlas-primary">
                Spectral Stress View
              </p>
              <AtlasMap
                sceneId={selectedSceneId}
                tileMetadata={tileMetadata}
                layer="stress"
                aoiBbox={selectedRegion?.bbox ?? null}
                heightClass="h-[200px]"
                viewport={syncViewport}
                onViewportChange={setSyncViewport}
                compact
                hideFooter
              />
            </div>
          </div>

          <p className="text-[10.5px] text-atlas-muted">
            Validated lead-time in days requires 4+ co-registered passes and independent field onset dates.
          </p>
        </section>

        {/* RIGHT — Crop Health Over Time */}
        <section
          aria-label="Crop health over time"
          className="flex flex-col justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Crop Health Over Time
              </h3>
              <p className="mt-0.5 text-[11px] text-atlas-muted">
                {delta
                  ? `Compared with ${delta.baseline_acquired_at.slice(0, 10)} (${delta.days_between} days apart)`
                  : "Aligned multi-date spectral indicators"}
              </p>
            </div>
            {trendStatus && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: `${trendStatus.color}18`,
                  color: trendStatus.color,
                }}
              >
                <trendStatus.icon className="h-3 w-3" aria-hidden="true" />
                {trendStatus.label}
              </span>
            )}
          </div>

          <CropHealthTrendChart
            points={trendObs}
            isLandsat={selectedSensor === "landsat"}
          />

          {delta && (
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="rounded-md border border-atlas-border bg-atlas-bg/60 py-1.5">
                <p className="text-[10px] text-atlas-muted">Greenness</p>
                <p className="tabular-mono font-semibold text-atlas-text">
                  {delta.mean_delta_ndvi !== null
                    ? `${delta.mean_delta_ndvi > 0 ? "+" : ""}${delta.mean_delta_ndvi.toFixed(3)}`
                    : "—"}
                </p>
              </div>
              <div className="rounded-md border border-atlas-border bg-atlas-bg/60 py-1.5">
                <p className="text-[10px] text-atlas-muted">Leaf Chlorophyll</p>
                <p className="tabular-mono font-semibold text-atlas-text">
                  {delta.mean_delta_ndre !== null
                    ? `${delta.mean_delta_ndre > 0 ? "+" : ""}${delta.mean_delta_ndre.toFixed(3)}`
                    : "—"}
                </p>
              </div>
              <div className="rounded-md border border-atlas-border bg-atlas-bg/60 py-1.5">
                <p className="text-[10px] text-atlas-muted">Moisture</p>
                <p className="tabular-mono font-semibold text-atlas-text">
                  {delta.mean_delta_ndmi !== null
                    ? `${delta.mean_delta_ndmi > 0 ? "+" : ""}${delta.mean_delta_ndmi.toFixed(3)}`
                    : "—"}
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 5. ANALYSIS RELIABILITY (40%) AND FIELD ACTION (60%) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
        {/* LEFT (40%) — Analysis Reliability */}
        <section
          aria-label="Analysis reliability and exclusions"
          className="flex flex-col justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface p-4 lg:col-span-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Analysis Reliability
              </h3>
              <p className="mt-0.5 text-[11px] text-atlas-muted">
                Mask-based false-alarm protection
              </p>
            </div>
            <span className="tabular-mono rounded-md bg-atlas-bg px-2.5 py-1 text-xs font-bold text-atlas-primary">
              {hasAnalysis ? `${reliabilityBuckets.usablePct.toFixed(1)}% usable` : "—"}
            </span>
          </div>

          {hasAnalysis ? (
            <>
              <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-atlas-bg">
                {reliabilityBuckets.items.map((item) =>
                  item.pct > 0 ? (
                    <div
                      key={item.key}
                      title={`${item.label}: ${item.count.toLocaleString()} px (${item.pct.toFixed(1)}%)`}
                      className="h-full transition-all duration-500"
                      style={{ width: `${item.pct}%`, backgroundColor: item.color }}
                    />
                  ) : null,
                )}
              </div>

              <ul className="space-y-1.5 text-xs">
                {reliabilityBuckets.items.map((item) => (
                  <li key={item.key} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-atlas-text">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="tabular-mono shrink-0 text-[11px] text-atlas-muted">
                      {item.pct.toFixed(1)}%
                    </span>
                  </li>
                ))}
              </ul>

              <p className="border-t border-atlas-border pt-2 text-[10.5px] leading-snug text-atlas-muted">
                {report
                  ? `Naive single-band red baseline flagged ${report.naive_baseline_flagged_pixels.toLocaleString()} px. Excluded pixels are quality/surface masks — not confirmed false alarms without field labels.`
                  : "Exclusions are applied before crop stress scoring."}
              </p>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-atlas-border bg-atlas-bg/40 p-4 text-center text-xs text-atlas-muted">
              Select a ready image to inspect exclusion reliability.
            </div>
          )}
        </section>

        {/* RIGHT (60%) — Areas Needing Attention */}
        <section
          aria-label="Areas needing attention"
          className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 lg:col-span-6"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Areas Needing Attention
              </h3>
              <p className="mt-0.5 text-[11px] text-atlas-muted">
                Top detected priority zones for field scouting
              </p>
            </div>
            <Link
              href="/reports"
              className="text-xs font-medium text-atlas-primary hover:underline"
            >
              All Zones →
            </Link>
          </div>

          {report && report.priority_zones.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-atlas-border text-[10px] uppercase tracking-wider text-atlas-muted">
                    <th className="py-2 pr-2">Zone</th>
                    <th className="py-2 pr-2">Area</th>
                    <th className="py-2 pr-2">Severity</th>
                    <th className="py-2 pr-2">Main Indicator</th>
                    <th className="py-2 pr-2">Inspection</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {report.priority_zones.slice(0, 5).map((zone) => (
                    <tr
                      key={zone.zone_id}
                      className="border-b border-atlas-border/60 last:border-b-0 hover:bg-atlas-bg/50"
                    >
                      <td className="tabular-mono py-2.5 pr-2 font-semibold text-atlas-text">
                        #{zone.rank}
                      </td>
                      <td className="tabular-mono py-2.5 pr-2 text-atlas-text">
                        {zone.area_ha.toFixed(1)} ha
                      </td>
                      <td className="py-2.5 pr-2">
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor: `${SEVERITY_COLORS[zone.severity_category] ?? "#9BA8B7"}18`,
                            color: SEVERITY_COLORS[zone.severity_category] ?? "#526174",
                          }}
                        >
                          {severityLabel(zone.severity_category)}
                        </span>
                      </td>
                      <td className="max-w-[160px] truncate py-2.5 pr-2 text-atlas-muted">
                        {zone.contributing_indicators[0]
                          ? formatIndicatorPlain(zone.contributing_indicators[0])
                          : "Spectral dip"}
                      </td>
                      <td className="max-w-[160px] truncate py-2.5 pr-2 text-atlas-muted">
                        {zone.recommended_action}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPixel({
                                lon: zone.centroid_lon,
                                lat: zone.centroid_lat,
                              });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                            className="whitespace-nowrap rounded-md border border-atlas-border bg-atlas-surface px-2 py-1 text-[11px] font-medium text-atlas-primary hover:border-atlas-primary hover:bg-atlas-primary hover:text-white"
                          >
                            Check on Map
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPixel({
                                lon: zone.centroid_lon,
                                lat: zone.centroid_lat,
                              });
                              router.push("/microscope");
                            }}
                            className="whitespace-nowrap rounded-md bg-atlas-bg px-2 py-1 text-[11px] font-medium text-atlas-text hover:bg-atlas-border/60"
                          >
                            Microscope
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex h-36 items-center justify-center rounded-md border border-dashed border-atlas-border bg-atlas-bg/40 p-4 text-center text-xs text-atlas-muted">
              {hasAnalysis
                ? "No high-priority stress clusters detected inside this region."
                : "Select a ready satellite image to view priority zones."}
            </div>
          )}
        </section>
      </div>

      {/* 6. COMPACT SINGLE-LINE DATA SOURCE FOOTER */}
      <footer
        aria-label="Satellite data source provenance"
        className="tabular-mono flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-atlas border border-atlas-border bg-atlas-surface px-4 py-2 text-[11px] text-atlas-muted"
      >
        <span>
          <strong className="font-semibold text-atlas-text">
            {formatSensorName(report?.provenance.sensor ?? selectedSensor)}
          </strong>{" "}
          · Capture:{" "}
          {report?.provenance.acquired_at?.slice(0, 10) ??
            selectedScene?.acquired_at?.slice(0, 10) ??
            "—"}{" "}
          · Resolution:{" "}
          {report?.provenance.analysis_resolution_m
            ? `${report.provenance.analysis_resolution_m} m`
            : selectedSensor === "emit"
              ? "60 m"
              : "10–20 m"}{" "}
          · Bands:{" "}
          {report?.provenance.band_count ??
            (selectedSensor === "emit" ? 285 : 12)}{" "}
          · Source:{" "}
          {report?.provenance.acquisition_mode ??
            selectedScene?.acquisition_mode ??
            "local/live"}
        </span>
        <span>
          Updated:{" "}
          {report?.provenance.last_updated_at?.slice(0, 16).replace("T", " ") ??
            selectedScene?.ingested_at?.slice(0, 16).replace("T", " ") ??
            "—"}
        </span>
      </footer>
    </div>
  );
}
