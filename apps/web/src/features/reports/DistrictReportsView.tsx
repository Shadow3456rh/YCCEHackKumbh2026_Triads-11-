"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CloudSun,
  Download,
  Printer,
  Scan,
  Sprout,
} from "lucide-react";
import { IntelligenceCard } from "@/components/feedback/IntelligenceCard";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { WeatherIntelligenceCard } from "@/components/feedback/WeatherIntelligenceCard";
import { postAnalysisIntelligence } from "@/lib/api/runtime";
import {
  fetchWeatherContext,
  type WeatherContextResponse,
} from "@/lib/api/weather";
import type { SceneIntelligenceResponse } from "@/lib/api/types";
import {
  exportDistrictReport,
  generateDistrictReport,
  isNoOverlapError,
  resolveReportAoi,
  type DistrictReportResponse,
  type ReportExportFormat,
  type ReportScopeType,
} from "@/lib/api/reports";
import {
  formatIndicatorPlain,
  formatMetric,
  formatSceneOptionLabel,
  formatSensorName,
  SEVERITY_COLORS,
  severityLabel,
  sortScenesForUi,
} from "@/lib/formatters";
import { formatExclusionLabel } from "@/lib/science/plain-language";
import { useAtlas } from "@/lib/state/atlas-context";

function ReportCircularRing({
  pct,
  centerText,
  color = "#2457D6",
}: {
  pct: number | null;
  centerText: string;
  color?: string;
}) {
  const radius = 21;
  const circumference = 2 * Math.PI * radius;
  const clamped = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative h-14 w-14 shrink-0" aria-hidden="true">
      <svg viewBox="0 0 56 56" className="h-full w-full -rotate-90">
        <circle
          cx="28"
          cy="28"
          r={radius}
          fill="none"
          stroke="#DCE3EB"
          strokeWidth="5"
        />
        <circle
          cx="28"
          cy="28"
          r={radius}
          fill="none"
          stroke={pct === null ? "#CBD5E1" : color}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-500 ease-out"
        />
      </svg>
      <span className="tabular-mono absolute inset-0 flex items-center justify-center text-[10px] font-bold text-atlas-text">
        {centerText}
      </span>
    </div>
  );
}

function summarizeReportHealth(stressPct: number) {
  const clamped = Math.max(0, Math.min(100, stressPct));
  if (clamped < 25) {
    return {
      key: "healthy",
      headline: "Mostly Healthy",
      color: SEVERITY_COLORS.healthy,
      note: "Most checked cropland shows normal greenness and moisture.",
      next: "Keep regular watering and check again on the next satellite pass.",
    };
  }
  if (clamped < 45) {
    return {
      key: "mild_stress",
      headline: "Mild Stress",
      color: SEVERITY_COLORS.mild_stress,
      note: "Some patches show early dip in moisture or leaf vigor.",
      next: "Walk the top flagged spots below before stress spreads.",
    };
  }
  if (clamped < 70) {
    return {
      key: "moderate_stress",
      headline: "Moderate Stress",
      color: SEVERITY_COLORS.moderate_stress,
      note: "A noticeable share of cropland needs field verification.",
      next: "Prioritize the top spots listed below for soil & leaf checks.",
    };
  }
  return {
    key: "severe_stress",
    headline: "High Stress",
    color: SEVERITY_COLORS.severe_stress,
    note: "Large areas show strong stress indicators in this image.",
    next: "Inspect priority zones immediately and verify irrigation/crop condition.",
  };
}

export function DistrictReportsView() {
  const router = useRouter();
  const {
    selectedRegion,
    selectedSensor,
    scenes,
    selectedSceneId,
    selectScene,
    setSelectedPixel,
  } = useAtlas();

  const [scopeType, setScopeType] = useState<ReportScopeType>("user_aoi");
  const [scopeName, setScopeName] = useState<string>(
    selectedRegion ? selectedRegion.label : "Selected Scene Footprint",
  );
  const [boundarySource, setBoundarySource] = useState<string>("");
  const [report, setReport] = useState<DistrictReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState<boolean>(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [intelligence, setIntelligence] =
    useState<SceneIntelligenceResponse | null>(null);
  const [loadingIntelligence, setLoadingIntelligence] = useState<boolean>(false);

  const [weatherData, setWeatherData] = useState<WeatherContextResponse | null>(null);
  const [loadingWeather, setLoadingWeather] = useState<boolean>(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  const [exportingFormat, setExportingFormat] =
    useState<ReportExportFormat | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [showPrintSheet, setShowPrintSheet] = useState<boolean>(false);

  useEffect(() => {
    const onBeforePrint = () => setShowPrintSheet(true);
    const onAfterPrint = () => setShowPrintSheet(false);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
    };
  }, []);

  const handlePrintReport = () => {
    if (!report) return;
    setShowPrintSheet(true);
    window.setTimeout(() => {
      window.print();
    }, 90);
  };

  const [usedImageFootprint, setUsedImageFootprint] = useState<boolean>(false);

  const selectedScene = useMemo(
    () => scenes.find((s) => s.scene_id === selectedSceneId) ?? null,
    [scenes, selectedSceneId],
  );

  const resolvedArea = useMemo(
    () => resolveReportAoi(selectedRegion, selectedScene),
    [selectedRegion, selectedScene],
  );

  useEffect(() => {
    if (resolvedArea.fellBackToScene) {
      setScopeName(resolvedArea.scopeName);
    } else if (selectedRegion) {
      setScopeName(selectedRegion.label);
    }
  }, [selectedRegion, resolvedArea.fellBackToScene, resolvedArea.scopeName]);

  const requestPayload = useMemo(() => {
    if (!selectedSceneId) return null;
    return {
      scene_id: selectedSceneId,
      aoi: resolvedArea.aoi,
      scope_type: scopeType,
      scope_name:
        scopeName.trim() || resolvedArea.scopeName || "Selected Analysis AOI",
      boundary_source:
        scopeType === "verified_district" ? boundarySource.trim() || null : null,
      top_k_zones: 5,
      use_llm_wording: false,
    };
  }, [
    selectedSceneId,
    resolvedArea.aoi,
    resolvedArea.scopeName,
    scopeType,
    scopeName,
    boundarySource,
  ]);

  useEffect(() => {
    if (!requestPayload) {
      setReport(null);
      setReportError(null);
      setLoadingReport(false);
      setUsedImageFootprint(false);
      return;
    }

    if (
      requestPayload.scope_type === "verified_district" &&
      !requestPayload.boundary_source
    ) {
      setReport(null);
      setReportError(
        "Enter an explicit verified boundary source identifier or switch to User AOI / Farm Polygon scope.",
      );
      return;
    }

    const controller = new AbortController();
    setLoadingReport(true);
    setReportError(null);
    setUsedImageFootprint(resolvedArea.fellBackToScene);

    const runLoad = async () => {
      let activePayload = requestPayload;
      let res: DistrictReportResponse;
      try {
        res = await generateDistrictReport(activePayload, controller.signal);
      } catch (err) {
        if (
          !controller.signal.aborted &&
          activePayload.aoi !== null &&
          isNoOverlapError(err)
        ) {
          activePayload = {
            ...activePayload,
            aoi: null,
            scope_name: selectedScene?.acquired_at
              ? `Satellite Image (${selectedScene.acquired_at.slice(0, 10)})`
              : "Selected Satellite Image",
          };
          if (!controller.signal.aborted) {
            setUsedImageFootprint(true);
          }
          res = await generateDistrictReport(activePayload, controller.signal);
        } else {
          throw err;
        }
      }

      if (!controller.signal.aborted) {
        setReport(res);
        setLoadingReport(false);
      }

      setLoadingIntelligence(true);
      try {
        const intelRes = await postAnalysisIntelligence(
          {
            scene_id: activePayload.scene_id,
            aoi: activePayload.aoi,
            max_clusters: 5,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setIntelligence(intelRes);
          setLoadingIntelligence(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setIntelligence(null);
          setLoadingIntelligence(false);
        }
      }
    };

    void runLoad().catch((err) => {
      if (!controller.signal.aborted) {
        setReport(null);
        setReportError(
          err instanceof Error && err.message
            ? err.message
            : "Could not build report.",
        );
        setLoadingReport(false);
      }
    });

    return () => controller.abort();
  }, [requestPayload, resolvedArea.fellBackToScene, selectedScene?.acquired_at]);

  // Fetch aligned Open-Meteo weather context for the report area centroid & pass date.
  useEffect(() => {
    if (!report) {
      setWeatherData(null);
      setWeatherError(null);
      setLoadingWeather(false);
      return;
    }
    const [minLon, minLat, maxLon, maxLat] = report.aoi_bbox_wgs84;
    const centerLat = (minLat + maxLat) / 2;
    const centerLon = (minLon + maxLon) / 2;
    const targetDate = report.provenance.acquired_at.slice(0, 10);

    const controller = new AbortController();
    setLoadingWeather(true);
    setWeatherError(null);
    void fetchWeatherContext(
      {
        lat: centerLat,
        lon: centerLon,
        date: targetDate,
        days: 30,
        sceneId: report.provenance.scene_id,
      },
      controller.signal,
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setWeatherData(res);
          setLoadingWeather(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setWeatherData(null);
          setWeatherError(
            err instanceof Error ? err.message : "Could not load weather history.",
          );
          setLoadingWeather(false);
        }
      });

    return () => controller.abort();
  }, [report]);

  const handleExport = async (format: ReportExportFormat) => {
    if (!requestPayload) return;
    setExportingFormat(format);
    setExportError(null);
    setExportStatus(null);
    try {
      const exportPayload = usedImageFootprint
        ? {
            ...requestPayload,
            aoi: null,
            scope_name:
              report?.scope_name ||
              (selectedScene?.acquired_at
                ? `Satellite Image (${selectedScene.acquired_at.slice(0, 10)})`
                : "Selected Satellite Image"),
          }
        : requestPayload;

      let exported: { blob: Blob; filename: string };
      try {
        exported = await exportDistrictReport(exportPayload, format);
      } catch (err) {
        if (exportPayload.aoi !== null && isNoOverlapError(err)) {
          setUsedImageFootprint(true);
          exported = await exportDistrictReport(
            {
              ...exportPayload,
              aoi: null,
              scope_name: selectedScene?.acquired_at
                ? `Satellite Image (${selectedScene.acquired_at.slice(0, 10)})`
                : "Selected Satellite Image",
            },
            format,
          );
        } else {
          throw err;
        }
      }

      const { blob, filename } = exported;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportStatus(`Downloaded ${filename}.`);
    } catch (err) {
      setExportError(
        err instanceof Error && err.message
          ? err.message
          : "Export failed.",
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const sortedScenes = sortScenesForUi(scenes).filter(
    (s) => s.sensor === selectedSensor,
  );

  const ab = report?.area_breakdown ?? null;
  const exclusionEntries = report
    ? Object.entries(report.exclusion_reason_counts).sort((a, b) => b[1] - a[1])
    : [];

  const severityRows = ab
    ? [
        {
          key: "severe_stress",
          label: severityLabel("severe_stress"),
          areaHa: ab.severe_stress_area_ha,
          count: report?.severity_counts.severe ?? 0,
        },
        {
          key: "moderate_stress",
          label: severityLabel("moderate_stress"),
          areaHa: ab.moderate_stress_area_ha,
          count: report?.severity_counts.moderate ?? 0,
        },
        {
          key: "mild_stress",
          label: severityLabel("mild_stress"),
          areaHa: ab.mild_stress_area_ha,
          count: report?.severity_counts.mild ?? 0,
        },
        {
          key: "healthy",
          label: severityLabel("healthy"),
          areaHa: ab.healthy_area_ha,
          count: report?.severity_counts.healthy ?? 0,
        },
      ]
    : [];

  return (
    <div key={selectedSensor} className="atlas-enter space-y-4">
      {showPrintSheet && report && ab && (() => {
        const pStressPct = Math.max(
          0,
          Math.min(100, ab.potential_stress_pct_of_eligible),
        );
        const pHealthScore = Math.max(0, Math.min(100, Math.round(100 - pStressPct)));
        const pHealthMeta = summarizeReportHealth(pStressPct);
        const pCoveragePct =
          ab.total_region_area_ha > 0
            ? Math.min(100, (ab.observed_area_ha / ab.total_region_area_ha) * 100)
            : 0;
        const pDay =
          weatherData?.selected_day ??
          weatherData?.daily?.find((d) => d.date === weatherData.target_date) ??
          null;
        const pOutlook =
          weatherData && Array.isArray(weatherData.outlook)
            ? weatherData.outlook
            : [];
        const pClearPct = intelligence
          ? Math.max(0, Math.min(100, intelligence.cloud_mask.clear_sky_pct))
          : 0;
        const pDonutC = 2 * Math.PI * 22;
        return (
        <article
          aria-label="Printable crop health report"
          className="space-y-3 bg-white p-1 text-xs text-[#142033]"
        >
          {/* Card Header */}
          <header className="atlas-print-avoid-break flex items-center justify-between gap-3 rounded-2xl border border-[#DCE3EB] bg-[#F2F7FF] px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex rounded-full bg-[#2457D6] px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white">
                  SpectraEarth
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[9px] font-semibold text-[#2457D6]">
                  {formatSensorName(report.provenance.sensor)}
                </span>
              </div>
              <h1 className="mt-1 font-heading text-lg font-bold text-[#142033]">
                Crop Health Report · {report.scope_name}
              </h1>
              <p className="text-[10px] text-[#526174]">
                {report.scope_type === "verified_district"
                  ? "District Boundary"
                  : report.scope_type === "farm_polygon"
                    ? "Farm Boundary"
                    : "Selected Area"}
                {report.boundary_source ? ` · ${report.boundary_source}` : ""} ·{" "}
                {report.provenance.analysis_resolution_m} m ·{" "}
                {report.provenance.band_count} bands
              </p>
            </div>
            <div className="shrink-0 space-y-0.5 rounded-xl bg-white px-3 py-2 text-right text-[9.5px] text-[#526174]">
              <p className="tabular-mono font-semibold text-[#142033]">
                {report.report_id}
              </p>
              <p className="tabular-mono">
                Pass: {report.provenance.acquired_at.slice(0, 10)}
              </p>
              <p className="tabular-mono">
                {report.aoi_bbox_wgs84.map((n) => n.toFixed(3)).join(", ")}
              </p>
            </div>
          </header>

          {/* Row 1: Common Crop Health Score + 2x2 Circular Metric Rings */}
          <div className="atlas-print-avoid-break grid grid-cols-2 gap-3">
            <section className="flex flex-col justify-between gap-2 rounded-2xl border border-[#DCE3EB] bg-[#F5F9FF] p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-[#2457D6]">
                    Common Crop Health Score
                  </p>
                  <div className="mt-0.5 flex items-baseline gap-2">
                    <span className="tabular-mono font-heading text-2xl font-bold text-[#142033]">
                      {pHealthScore} / 100
                    </span>
                    <span className="text-[11px] font-semibold text-[#142033]">
                      {pHealthMeta.headline}
                    </span>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[9.5px] font-semibold text-[#142033]">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: pHealthMeta.color }}
                  />
                  {pStressPct.toFixed(1)}% stress
                </span>
              </div>

              <div className="space-y-0.5">
                <div className="relative h-2 w-full overflow-hidden rounded-full bg-white">
                  <div className="flex h-full w-full">
                    <div className="h-full w-[25%] bg-[#2E7D32]" />
                    <div className="h-full w-[20%] bg-[#D6A600]" />
                    <div className="h-full w-[25%] bg-[#DD751E]" />
                    <div className="h-full w-[30%] bg-[#B83232]" />
                  </div>
                  <span
                    className="absolute top-0 h-full w-2 -translate-x-1/2 rounded-full border border-white bg-[#142033]"
                    style={{ left: `${pStressPct}%` }}
                  />
                </div>
                <div className="tabular-mono flex justify-between text-[8px] text-[#526174]">
                  <span>0 Healthy</span>
                  <span>25 Mild</span>
                  <span>45 Mod</span>
                  <span>70 High</span>
                  <span>100</span>
                </div>
              </div>

              <div className="space-y-0.5 rounded-xl bg-white px-2.5 py-2 text-[10px] leading-snug">
                <p>
                  <strong>Status:</strong> {report.headline_summary}
                </p>
                <p className="text-[#526174]">
                  <strong className="text-[#142033]">Next:</strong> {pHealthMeta.next}
                </p>
              </div>
            </section>

            <section className="grid grid-cols-2 gap-2">
              {[
                {
                  title: "Crop Checked",
                  val: `${ab.analyzed_agricultural_area_ha.toFixed(1)} ha`,
                  pill: `${ab.eligible_coverage_pct_of_observed.toFixed(0)}% clear`,
                  pct: ab.eligible_coverage_pct_of_observed,
                  color: "#2457D6",
                },
                {
                  title: "Stressed Area",
                  val: `${ab.total_potential_stress_area_ha.toFixed(1)} ha`,
                  pill: `High: ${ab.severe_stress_area_ha.toFixed(1)} ha`,
                  pct: pStressPct,
                  color: pHealthMeta.color,
                },
                {
                  title: "Clear Sky Land",
                  val: `${ab.usable_coverage_pct_of_observed.toFixed(1)}%`,
                  pill: `${ab.excluded_or_unknown_area_ha.toFixed(1)} ha skip`,
                  pct: ab.usable_coverage_pct_of_observed,
                  color: "#2457D6",
                },
                {
                  title: "Selected Area",
                  val: `${ab.total_region_area_ha.toFixed(1)} ha`,
                  pill: `Out: ${ab.unobserved_outside_scene_area_ha.toFixed(1)} ha`,
                  pct: pCoveragePct,
                  color: "#2457D6",
                },
              ].map((card) => (
                <div
                  key={`pr-ring-${card.title}`}
                  className="flex items-center gap-2 rounded-2xl border border-[#DCE3EB] bg-[#F8FBFF] p-2.5"
                >
                  <ReportCircularRing
                    pct={card.pct}
                    color={card.color}
                    centerText={`${Math.round(card.pct)}%`}
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-[9.5px] font-semibold text-[#526174]">
                      {card.title}
                    </p>
                    <p className="tabular-mono text-xs font-bold text-[#142033]">
                      {card.val}
                    </p>
                    <span className="inline-block rounded-full bg-[#EBF2FF] px-1.5 py-0.5 text-[8.5px] font-medium text-[#2457D6]">
                      {card.pill}
                    </span>
                  </div>
                </div>
              ))}
            </section>
          </div>

          {/* Row 2: All Technical Scores + Weather Card */}
          <div className="atlas-print-avoid-break grid grid-cols-2 gap-3">
            <section className="space-y-2 rounded-2xl border border-[#DCE3EB] bg-white p-3">
              <div className="flex items-center justify-between">
                <h2 className="font-heading text-xs font-semibold text-[#142033]">
                  All Technical Scores
                </h2>
                <span className="tabular-mono text-[8.5px] text-[#526174]">
                  {report.provenance.crs}
                </span>
              </div>
              <dl className="tabular-mono grid grid-cols-4 gap-1.5">
                {[
                  ["Healthy", `${ab.healthy_area_ha.toFixed(1)} ha`],
                  ["Mild", `${ab.mild_stress_area_ha.toFixed(1)} ha`],
                  ["Moderate", `${ab.moderate_stress_area_ha.toFixed(1)} ha`],
                  ["Severe", `${ab.severe_stress_area_ha.toFixed(1)} ha`],
                  ["Eligible px", ab.eligible_pixels.toLocaleString()],
                  ["Excluded px", ab.excluded_pixels.toLocaleString()],
                  ["Bands", `${report.provenance.band_count}`],
                  ["Reconciled", ab.reconciliation_ok ? "Yes" : "No"],
                ].map(([lbl, val]) => (
                  <div key={`pr-t-${lbl}`} className="rounded-xl bg-[#F4F8FF] px-2 py-1.5">
                    <dt className="text-[8px] text-[#526174]">{lbl}</dt>
                    <dd className="text-[10px] font-semibold text-[#142033]">{val}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="flex flex-col justify-between gap-1.5 rounded-2xl border border-[#DCE3EB] bg-[#F5F9FF] p-3">
              <div className="flex items-center justify-between">
                <h2 className="font-heading text-xs font-semibold text-[#142033]">
                  Weather
                </h2>
                <span className="tabular-mono text-[8.5px] text-[#526174]">
                  {weatherData?.target_date ?? report.provenance.acquired_at.slice(0, 10)}
                </span>
              </div>
              {weatherData?.available && pDay ? (
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between rounded-xl bg-white px-2.5 py-1.5">
                    <span className="tabular-mono font-heading text-base font-bold text-[#142033]">
                      {pDay.temp_max_c !== null ? `${Math.round(pDay.temp_max_c)}°C` : "—"}
                      {pDay.temp_min_c !== null ? ` / ${Math.round(pDay.temp_min_c)}°` : ""}
                    </span>
                    <span className="tabular-mono text-[9.5px] text-[#526174]">
                      Rain {pDay.precipitation_mm !== null ? `${pDay.precipitation_mm.toFixed(1)} mm` : "—"}
                      {pDay.humidity_mean_pct !== null ? ` · RH ${Math.round(pDay.humidity_mean_pct)}%` : ""}
                    </span>
                  </div>
                  {pOutlook.length > 0 && (
                    <div className="grid grid-cols-5 gap-1 text-center">
                      {pOutlook.map((d) => (
                        <div key={`pr-w-${d.date}`} className="rounded-lg bg-white px-1 py-1 text-[8.5px]">
                          <p className="text-[#526174]">{d.date.slice(5)}</p>
                          <p className="tabular-mono font-bold text-[#142033]">
                            {d.temp_max_c !== null ? `${Math.round(d.temp_max_c)}°` : "—"}
                          </p>
                          <p className="tabular-mono text-[#2457D6]">
                            {d.rain_chance_pct !== null ? `${d.rain_chance_pct}%` : `${(d.precipitation_mm ?? 0).toFixed(0)}mm`}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                  {weatherData.outlook_summary && (
                    <p className="text-[9px] text-[#526174]">{weatherData.outlook_summary}</p>
                  )}
                </div>
              ) : (
                <p className="rounded-xl bg-white px-2.5 py-2 text-[9.5px] text-[#526174]">
                  Weather data unavailable for this date.
                </p>
              )}
            </section>
          </div>

          {/* Row 3: Crop Health Breakdown + Skipped Non-Crop Areas */}
          <div className="atlas-print-avoid-break grid grid-cols-2 gap-3">
            <section className="space-y-2 rounded-2xl border border-[#DCE3EB] bg-white p-3">
              <h2 className="font-heading text-xs font-semibold text-[#142033]">
                Crop Health Breakdown
              </h2>
              <ul className="space-y-1.5 text-[10px]">
                {severityRows.map((item) => {
                  const pct = (item.count / Math.max(1, ab.eligible_pixels)) * 100;
                  return (
                    <li key={`pr-sev-${item.key}`} className="space-y-0.5">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#142033]">{item.label}</span>
                        <span className="tabular-mono text-[#526174]">
                          {item.areaHa.toFixed(1)} ha · {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F1F4F8]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, pct).toFixed(1)}%`,
                            backgroundColor: SEVERITY_COLORS[item.key] ?? "#9BA8B7",
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="space-y-2 rounded-2xl border border-[#DCE3EB] bg-white p-3">
              <div className="flex items-center justify-between">
                <h2 className="font-heading text-xs font-semibold text-[#142033]">
                  Skipped Non-Crop Areas
                </h2>
                <span className="tabular-mono rounded-full bg-[#F4F8FF] px-2 py-0.5 text-[8.5px] font-medium text-[#2457D6]">
                  Naive: {report.naive_baseline_flagged_pixels.toLocaleString()} px
                </span>
              </div>
              {exclusionEntries.length > 0 ? (
                <div className="grid grid-cols-2 gap-1.5 text-[9.5px]">
                  {exclusionEntries.map(([code, cnt]) => (
                    <div
                      key={`pr-ex-${code}`}
                      className="flex items-center justify-between rounded-xl bg-[#F4F8FF] px-2 py-1.5"
                    >
                      <span className="truncate text-[#142033]">{formatExclusionLabel(code)}</span>
                      <span className="tabular-mono shrink-0 font-semibold text-[#526174]">
                        {(cnt * ab.pixel_area_ha).toFixed(1)} ha
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[10px] text-[#526174]">
                  No non-crop areas skipped inside this boundary.
                </p>
              )}
            </section>
          </div>

          {/* Row 4: Cloud Mask Donut & Risk Bar (Card Style) */}
          {intelligence && (
            <section className="atlas-print-avoid-break grid grid-cols-2 gap-3 rounded-2xl border border-[#DCE3EB] bg-white p-3">
              <div className="flex items-center gap-3 rounded-xl bg-[#F4F8FF] p-2.5">
                <div className="relative h-14 w-14 shrink-0">
                  <svg viewBox="0 0 56 56" className="h-full w-full -rotate-90">
                    <circle cx="28" cy="28" r="22" fill="none" stroke="#CBD5E1" strokeWidth="6" />
                    <circle
                      cx="28"
                      cy="28"
                      r="22"
                      fill="none"
                      stroke="#2457D6"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={`${(pClearPct / 100) * pDonutC} ${pDonutC}`}
                    />
                  </svg>
                  <span className="tabular-mono absolute inset-0 flex items-center justify-center text-[10px] font-bold text-[#142033]">
                    {pClearPct.toFixed(0)}%
                  </span>
                </div>
                <div className="space-y-1 text-[9.5px]">
                  <p className="font-semibold text-[#142033]">Sky &amp; Cloud Cover</p>
                  <p className="tabular-mono text-[#526174]">
                    Clear {intelligence.cloud_mask.clear_sky_pct.toFixed(0)}% · Cloud {intelligence.cloud_mask.cloud_masked_pct.toFixed(0)}% · Shadow {intelligence.cloud_mask.shadow_masked_pct.toFixed(0)}%
                  </p>
                </div>
              </div>

              <div className="flex flex-col justify-center gap-1.5 rounded-xl bg-[#F4F8FF] p-2.5">
                <div className="flex items-center justify-between text-[9.5px]">
                  <span className="font-semibold text-[#142033]">Field Risk Forecast</span>
                  {intelligence.mean_ml_risk_0_100 !== null && (
                    <span className="tabular-mono font-semibold text-[#2457D6]">
                      Avg {intelligence.mean_ml_risk_0_100.toFixed(0)}/100
                    </span>
                  )}
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white">
                  {(["low", "watch", "elevated", "critical"] as const).map((lvl) => {
                    const tot = Object.values(intelligence.predicted_risk_area_ha).reduce((a, b) => a + b, 0) || 1;
                    const val = intelligence.predicted_risk_area_ha[lvl] ?? 0;
                    const color = lvl === "low" ? "#2E7D32" : lvl === "watch" ? "#D6A600" : lvl === "elevated" ? "#DD751E" : "#B83232";
                    return val > 0 ? (
                      <div key={`pr-rk-${lvl}`} style={{ width: `${(val / tot) * 100}%`, backgroundColor: color }} />
                    ) : null;
                  })}
                </div>
                <div className="tabular-mono flex justify-between text-[8.5px] text-[#526174]">
                  <span>Low {(intelligence.predicted_risk_area_ha.low ?? 0).toFixed(0)} ha</span>
                  <span>Watch {(intelligence.predicted_risk_area_ha.watch ?? 0).toFixed(0)} ha</span>
                  <span>Elev {(intelligence.predicted_risk_area_ha.elevated ?? 0).toFixed(0)} ha</span>
                  <span>High {(intelligence.predicted_risk_area_ha.critical ?? 0).toFixed(0)} ha</span>
                </div>
              </div>
            </section>
          )}

          {/* Row 5: Priority Inspection Spots (Compact Mini-Cards) */}
          {report.priority_zones.length > 0 && (
            <section className="atlas-print-avoid-break space-y-2 rounded-2xl border border-[#DCE3EB] bg-white p-3">
              <h2 className="font-heading text-xs font-semibold text-[#142033]">
                Top Spots to Visit ({report.priority_zones.length})
              </h2>
              <div className="grid grid-cols-2 gap-2">
                {report.priority_zones.map((z) => (
                  <div
                    key={`pr-z-${z.zone_id}`}
                    className="space-y-0.5 rounded-xl bg-[#F4F8FF] px-2.5 py-2 text-[9.5px]"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[#142033]">
                        #{z.rank} · {severityLabel(z.severity_category)}
                      </span>
                      <span className="tabular-mono rounded-full bg-white px-1.5 py-0.5 font-semibold text-[#142033]">
                        {z.mean_severity_0_100.toFixed(0)}/100 · {z.area_ha.toFixed(1)} ha
                      </span>
                    </div>
                    <p className="tabular-mono text-[#526174]">
                      {z.centroid_lat.toFixed(4)}N, {z.centroid_lon.toFixed(4)}E
                    </p>
                    <p className="text-[#526174]">
                      {z.contributing_indicators.map(formatIndicatorPlain).join(" · ")}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Row 6: Source & Field Notes */}
          <div className="atlas-print-avoid-break grid grid-cols-2 gap-3">
            <section className="space-y-1 rounded-2xl border border-[#DCE3EB] bg-white p-3 text-[9.5px] text-[#526174]">
              <h2 className="font-heading text-xs font-semibold text-[#142033]">
                Satellite Source
              </h2>
              <p className="tabular-mono break-all text-[#142033]">
                {report.provenance.scene_id}
              </p>
              <p>
                {report.provenance.crs} · {report.provenance.band_count} bands (
                {report.provenance.wavelength_range_nm[0].toFixed(0)}–
                {report.provenance.wavelength_range_nm[1].toFixed(0)} nm) · Pipeline{" "}
                {report.provenance.pipeline_version}
              </p>
              {report.temporal_delta && (
                <p className="tabular-mono">
                  Change ({report.temporal_delta.days_between}d): ΔNDVI{" "}
                  {formatMetric(report.temporal_delta.mean_delta_ndvi, 3)} · ΔNDRE{" "}
                  {formatMetric(report.temporal_delta.mean_delta_ndre, 3)} · ΔNDMI{" "}
                  {formatMetric(report.temporal_delta.mean_delta_ndmi, 3)}
                </p>
              )}
            </section>

            <section className="space-y-1 rounded-2xl border border-[#DCE3EB] bg-white p-3 text-[9.5px] text-[#526174]">
              <h2 className="font-heading text-xs font-semibold text-[#142033]">
                Field Notes
              </h2>
              <ul className="list-disc space-y-0.5 pl-3.5">
                {report.field_verification_guidance.slice(0, 2).map((g, i) => (
                  <li key={`prg-${i}`}>{g}</li>
                ))}
                {report.scientific_caveats.slice(0, 2).map((c, i) => (
                  <li key={`prc-${i}`}>{c}</li>
                ))}
              </ul>
            </section>
          </div>

          <p className="pt-1 text-center text-[8.5px] text-[#64748B]">
            Generated by SpectraEarth · Provisional satellite reflectance indicators only — verify in the field before action.
          </p>
        </article>
        );
      })()}

      {/* Interactive Screen Report View (hidden while printing) */}
      <div className={showPrintSheet ? "hidden" : "space-y-4 print:hidden"}>
      {/* Top Control Bar (Microscope-style pill toolbar) */}
      <section
        aria-label="Reporting scope and deterministic exports"
        className="atlas-card space-y-3 bg-[linear-gradient(135deg,#FFFFFF_0%,#F2F7FF_100%)] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-9 items-center rounded-full bg-atlas-skySoft px-3.5 text-xs font-semibold text-atlas-primary">
              {formatSensorName(selectedSensor)}
            </span>

            <label className="sr-only" htmlFor="report-scene-select">
              Satellite Image
            </label>
            <select
              id="report-scene-select"
              aria-label="Report target scene"
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="h-9 max-w-[300px] rounded-full border border-atlas-border bg-white px-4 text-xs font-medium text-atlas-text shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <option value="">Choose a ready image</option>
              {sortedScenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {formatSceneOptionLabel(scene)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              disabled={!report}
              onClick={handlePrintReport}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-atlas-primary px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-atlas-primary/90 disabled:bg-atlas-border disabled:text-atlas-muted disabled:opacity-60"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print Report</span>
            </button>
            {(["pdf", "csv", "json"] as ReportExportFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                disabled={!report || exportingFormat !== null}
                onClick={() => void handleExport(fmt)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-atlas-primary/40 bg-white px-3.5 text-xs font-semibold text-atlas-primary shadow-sm transition-colors hover:bg-atlas-primary hover:text-white disabled:border-atlas-border disabled:bg-atlas-surface disabled:text-atlas-muted disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {exportingFormat === fmt
                    ? `Exporting ${fmt.toUpperCase()}…`
                    : `Export ${fmt.toUpperCase()}`}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 border-t border-atlas-border/70 pt-3 text-xs sm:grid-cols-3">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-atlas-muted">Area Type</span>
            <select
              aria-label="Report geometry scope"
              value={scopeType}
              onChange={(e) =>
                setScopeType(e.target.value as ReportScopeType)
              }
              className="h-9 w-full rounded-full border border-atlas-border bg-white px-3.5 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <option value="user_aoi">Selected Area</option>
              <option value="farm_polygon">Farm Boundary</option>
              <option value="verified_district">District Boundary</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-atlas-muted">Area Name</span>
            <input
              type="text"
              aria-label="Region label"
              value={scopeName}
              onChange={(e) => setScopeName(e.target.value)}
              className="h-9 w-full rounded-full border border-atlas-border bg-white px-3.5 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            />
          </label>

          {scopeType === "verified_district" ? (
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-atlas-muted">Boundary Source</span>
              <input
                type="text"
                aria-label="Verified boundary source"
                placeholder="e.g. Census District Map"
                value={boundarySource}
                onChange={(e) => setBoundarySource(e.target.value)}
                className="h-9 w-full rounded-full border border-atlas-border bg-white px-3.5 text-xs text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
              />
            </label>
          ) : (
            <div className="flex items-end">
              <div className="flex h-9 w-full items-center justify-between rounded-full bg-white/80 px-3.5 text-[11px] text-atlas-muted">
                <span>Scope</span>
                <span className="font-medium text-atlas-text">
                  {usedImageFootprint
                    ? "Full satellite image bounds"
                    : "Matches selected map area"}
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {loadingReport && (
        <StatusBanner
          tone="accent"
          loading
          estimatedSeconds={4}
          title="Building report"
          detail="Calculating crop area and top spots."
        />
      )}

      {reportError && (
        <StatusBanner
          title="Could not build report"
          detail={reportError}
          action={<SceneRecoveryActions />}
        />
      )}

      {exportError && (
        <StatusBanner title="Export failed" detail={exportError} />
      )}

      {exportStatus && (
        <StatusBanner
          tone="accent"
          title="Export ready"
          detail={exportStatus}
        />
      )}

      {report && ab ? (() => {
        const healthScore = Math.max(
          0,
          Math.min(100, Math.round(100 - ab.potential_stress_pct_of_eligible)),
        );
        const stressPct = Math.max(
          0,
          Math.min(100, ab.potential_stress_pct_of_eligible),
        );
        const healthMeta = summarizeReportHealth(stressPct);
        const coveragePct =
          ab.total_region_area_ha > 0
            ? Math.min(100, (ab.observed_area_ha / ab.total_region_area_ha) * 100)
            : 0;
        return (
        <>
          {/* Row 1 (2 cards in 1 row): Common Crop Health Score + 4 Compact Ring Cards */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <section
            aria-label="Common crop health score"
            className="atlas-card flex flex-col justify-between gap-2.5 bg-[linear-gradient(135deg,#FFFFFF_0%,#F0F6FF_100%)] p-4 text-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-atlas-primary">
                  Common Crop Health Score
                </p>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                  <span className="tabular-mono font-heading text-2xl font-bold tracking-tight text-atlas-text">
                    {healthScore} / 100
                  </span>
                  <span className="text-xs font-semibold text-atlas-text">
                    {healthMeta.headline}
                  </span>
                </div>
                <p className="tabular-mono text-[10px] text-atlas-muted">
                  Stress Share: {stressPct.toFixed(1)}% ·{" "}
                  {ab.analyzed_agricultural_area_ha.toFixed(1)} ha checked
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-atlas-text shadow-sm">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: healthMeta.color }}
                  />
                  {healthMeta.headline}
                </span>
                <span className="tabular-mono rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-atlas-primary shadow-sm">
                  {report.timing_ms.toFixed(0)} ms
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="relative h-2 w-full overflow-hidden rounded-full bg-white">
                <div className="flex h-full w-full opacity-90">
                  <div className="h-full w-[25%]" style={{ backgroundColor: "#2E7D32" }} />
                  <div className="h-full w-[20%]" style={{ backgroundColor: "#D6A600" }} />
                  <div className="h-full w-[25%]" style={{ backgroundColor: "#DD751E" }} />
                  <div className="h-full w-[30%]" style={{ backgroundColor: "#B83232" }} />
                </div>
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-full w-2 -translate-x-1/2 rounded-full border-2 border-white bg-atlas-text shadow"
                  style={{ left: `${stressPct}%` }}
                />
              </div>
              <div className="tabular-mono flex justify-between text-[9.5px] text-atlas-muted">
                <span>0 Healthy</span>
                <span>25 Mild</span>
                <span>45 Mod</span>
                <span>70 High</span>
                <span>100</span>
              </div>
            </div>

            <div className="space-y-1 rounded-2xl bg-white/85 px-3 py-2 text-[11px] leading-snug">
              <p className="text-atlas-text">
                <strong className="font-semibold">Status:</strong>{" "}
                {report.headline_summary}
              </p>
              <p className="text-atlas-muted">
                <strong className="font-semibold text-atlas-text">Next:</strong>{" "}
                {healthMeta.next}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-atlas-muted">
              <span>
                {formatSensorName(report.provenance.sensor)} ·{" "}
                <span className="tabular-mono text-atlas-text">
                  {report.provenance.acquired_at.slice(0, 10)}
                </span>{" "}
                · {report.provenance.analysis_resolution_m} m ·{" "}
                {report.provenance.band_count} bands
              </span>
              <span className="rounded-full bg-white px-2 py-0.5 font-medium text-atlas-text shadow-sm">
                {report.scope_name}
              </span>
            </div>
          </section>

          {/* Four Compact Circular Metric Ring Cards (2x2) */}
          <section
            aria-label="Zonal denominators and area reconciliation"
            className="grid grid-cols-2 gap-2.5"
          >
            <div className="atlas-card flex items-center gap-2.5 bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-3 text-xs">
              <ReportCircularRing
                pct={ab.eligible_coverage_pct_of_observed}
                centerText={`${Math.round(ab.eligible_coverage_pct_of_observed)}%`}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1">
                  <Sprout className="h-3 w-3 shrink-0 text-atlas-primary" aria-hidden="true" />
                  <p className="truncate text-[10.5px] font-semibold text-atlas-text">
                    Crop Area Checked
                  </p>
                </div>
                <p className="tabular-mono text-sm font-bold leading-none text-atlas-text">
                  {ab.analyzed_agricultural_area_ha.toFixed(1)} ha
                </p>
                <span className="inline-block rounded-full bg-atlas-skySoft px-2 py-0.5 text-[9.5px] font-medium text-atlas-primary">
                  {ab.eligible_coverage_pct_of_observed.toFixed(1)}% clear
                </span>
              </div>
            </div>

            <div className="atlas-card flex items-center gap-2.5 bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-3 text-xs">
              <ReportCircularRing
                pct={stressPct}
                color={healthMeta.color}
                centerText={`${Math.round(stressPct)}%`}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3 shrink-0 text-atlas-primary" aria-hidden="true" />
                  <p className="truncate text-[10.5px] font-semibold text-atlas-text">
                    Stressed Crop Area
                  </p>
                </div>
                <p className="tabular-mono text-sm font-bold leading-none text-atlas-text">
                  {ab.total_potential_stress_area_ha.toFixed(1)} ha
                </p>
                <span className="inline-block rounded-full bg-atlas-skySoft px-2 py-0.5 text-[9.5px] font-medium text-atlas-primary">
                  High: {ab.severe_stress_area_ha.toFixed(1)} ha
                </span>
              </div>
            </div>

            <div className="atlas-card flex items-center gap-2.5 bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-3 text-xs">
              <ReportCircularRing
                pct={ab.usable_coverage_pct_of_observed}
                centerText={`${Math.round(ab.usable_coverage_pct_of_observed)}%`}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1">
                  <CloudSun className="h-3 w-3 shrink-0 text-atlas-primary" aria-hidden="true" />
                  <p className="truncate text-[10.5px] font-semibold text-atlas-text">
                    Clear Sky Land
                  </p>
                </div>
                <p className="tabular-mono text-sm font-bold leading-none text-atlas-text">
                  {ab.usable_coverage_pct_of_observed.toFixed(1)}% clear
                </p>
                <span className="inline-block rounded-full bg-atlas-skySoft px-2 py-0.5 text-[9.5px] font-medium text-atlas-primary">
                  {ab.excluded_or_unknown_area_ha.toFixed(1)} ha skipped
                </span>
              </div>
            </div>

            <div className="atlas-card flex items-center gap-2.5 bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-3 text-xs">
              <ReportCircularRing
                pct={coveragePct}
                centerText={`${Math.round(coveragePct)}%`}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1">
                  <Scan className="h-3 w-3 shrink-0 text-atlas-primary" aria-hidden="true" />
                  <p className="truncate text-[10.5px] font-semibold text-atlas-text">
                    Total Selected Area
                  </p>
                </div>
                <p className="tabular-mono text-sm font-bold leading-none text-atlas-text">
                  {ab.total_region_area_ha.toFixed(1)} ha
                </p>
                <span className="inline-block rounded-full bg-atlas-skySoft px-2 py-0.5 text-[9.5px] font-medium text-atlas-primary">
                  Out: {ab.unobserved_outside_scene_area_ha.toFixed(1)} ha
                </span>
              </div>
            </div>
          </section>
          </div>

          {/* Row 2 (2 cards in 1 row): All Technical Scores + Weather */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <section
            aria-label="All technical scores"
            className="atlas-card space-y-2 p-3.5 text-xs text-atlas-muted"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-sm font-semibold text-atlas-text">
                All Technical Scores
              </h2>
              <span className="tabular-mono text-[10px] text-atlas-muted">
                {report.provenance.analysis_resolution_m} m grid ·{" "}
                {report.provenance.crs}
              </span>
            </div>

            <dl className="tabular-mono grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {[
                ["Healthy Area", `${ab.healthy_area_ha.toFixed(1)} ha`],
                ["Mild Stress", `${ab.mild_stress_area_ha.toFixed(1)} ha`],
                ["Moderate Stress", `${ab.moderate_stress_area_ha.toFixed(1)} ha`],
                ["Severe Stress", `${ab.severe_stress_area_ha.toFixed(1)} ha`],
                ["Eligible Pixels", ab.eligible_pixels.toLocaleString()],
                ["Excluded Pixels", ab.excluded_pixels.toLocaleString()],
                ["Bands", `${report.provenance.band_count} bands`],
                ["Reconciled", ab.reconciliation_ok ? "Yes" : "No"],
              ].map(([label, val]) => (
                <div key={label} className="atlas-soft-panel px-2 py-1.5">
                  <dt className="text-[9.5px] text-atlas-muted">{label}</dt>
                  <dd className="mt-0.5 text-[11px] font-semibold text-atlas-text">{val}</dd>
                </div>
              ))}
            </dl>

            <details className="text-[10.5px]">
              <summary className="cursor-pointer font-medium text-atlas-primary">
                Show formula &amp; source details
              </summary>
              <div className="mt-1 space-y-1">
                <p>
                  {report.provenance.sensor === "landsat"
                    ? "Common Score Weights (Landsat): NDVI 35.7% · NDMI 35.7% · SAM 28.6% (no red-edge band)."
                    : "Common Score Weights: NDVI 25% · NDRE 30% · NDMI 25% · SAM 20%."}
                </p>
                <p className="tabular-mono break-all">
                  {report.provenance.scene_id} · Pipeline{" "}
                  {report.provenance.pipeline_version} · {ab.area_calculation_method}
                </p>
              </div>
            </details>
          </section>

          {/* Weather Summary */}
          <WeatherIntelligenceCard
            data={weatherData}
            loading={loadingWeather}
            error={weatherError}
            title="Weather"
          />
          </div>

          {/* Temporal delta if available */}
          {report.temporal_delta && (
            <section
              aria-label="Date-to-date change summary"
              className="atlas-card p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-sm font-semibold text-atlas-text">
                  Change Over Time ·{" "}
                  {report.temporal_delta.baseline_acquired_at.slice(0, 10)} →{" "}
                  {report.temporal_delta.target_acquired_at.slice(0, 10)}
                </h3>
                <span className="tabular-mono text-atlas-muted">
                  {report.temporal_delta.days_between} days apart
                </span>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div
                  title="Mean NDVI change between the earlier and current image"
                  className="rounded border border-atlas-border bg-atlas-bg/50 p-2"
                >
                  <span className="text-atlas-muted">Crop Greenness</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(report.temporal_delta.mean_delta_ndvi, 4)}
                  </p>
                </div>
                <div
                  title="Mean NDRE change between the earlier and current image"
                  className="rounded border border-atlas-border bg-atlas-bg/50 p-2"
                >
                  <span className="text-atlas-muted">Leaf Health</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(report.temporal_delta.mean_delta_ndre, 4)}
                  </p>
                </div>
                <div
                  title="Mean NDMI change between the earlier and current image"
                  className="rounded border border-atlas-border bg-atlas-bg/50 p-2"
                >
                  <span className="text-atlas-muted">Crop Moisture</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(report.temporal_delta.mean_delta_ndmi, 4)}
                  </p>
                </div>
                <div
                  title="Mean 0 to 100 crop stress score change"
                  className="rounded border border-atlas-border bg-atlas-bg/50 p-2"
                >
                  <span className="text-atlas-muted">Stress Score</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(
                      report.temporal_delta.mean_delta_severity_0_100,
                      2,
                    )}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Severity Breakdown + Exclusion Reasons */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section
              aria-label="Computed severity breakdown"
              className="atlas-card p-4"
            >
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Crop Health Breakdown
              </h3>
              <ul className="mt-3 space-y-2.5 text-xs">
                {severityRows.map((item) => {
                  const denom = Math.max(1, ab.eligible_pixels);
                  const pct = (item.count / denom) * 100;
                  return (
                    <li key={item.key} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-medium text-atlas-text">
                          {item.label}
                        </span>
                        <span className="tabular-mono text-atlas-muted">
                          {item.areaHa.toFixed(1)} ha · {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-atlas-bg">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, pct).toFixed(1)}%`,
                            backgroundColor:
                              SEVERITY_COLORS[item.key] ?? "#9BA8B7",
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section
              aria-label="Confounder and quality exclusions"
              className="atlas-card p-4"
            >
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Skipped Non-Crop Areas
              </h3>
              <p className="mt-1 text-xs text-atlas-muted">
                Clouds, water, buildings, and bare soil removed before scoring crops.
              </p>

              {exclusionEntries.length > 0 ? (
                <dl className="mt-3 space-y-2 text-xs">
                  {exclusionEntries.map(([reason, count]) => (
                    <div
                      key={reason}
                      className="flex items-center justify-between border-b border-atlas-border pb-1.5"
                    >
                      <dt className="text-atlas-text">
                        {formatExclusionLabel(reason)}
                      </dt>
                      <dd className="tabular-mono text-atlas-muted">
                        {(count * ab.pixel_area_ha).toFixed(1)} ha
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="mt-2 text-xs text-atlas-muted">
                  No areas skipped inside this boundary.
                </p>
              )}
            </section>
          </div>

          {/* Dynamically Derived Priority Inspection Zones */}
          <section
            aria-label="Priority inspection zones"
            className="atlas-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Top Spots to Visit
              </h3>
              <span className="text-[11px] text-atlas-muted">
                Click Check Spot to inspect on the map.
              </span>
            </div>

            {report.priority_zones.length > 0 ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-atlas-border text-[11px] uppercase tracking-wider text-atlas-muted">
                      <th className="py-2 pr-3">Spot</th>
                      <th className="py-2 pr-3">Location</th>
                      <th className="py-2 pr-3">Area</th>
                      <th className="py-2 pr-3">Stress Score</th>
                      <th className="py-2 pr-3">Main Reason</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.priority_zones.map((zone) => (
                      <tr
                        key={zone.zone_id}
                        className="border-b border-atlas-border/60"
                      >
                        <td className="py-2 pr-3 font-medium text-atlas-text">
                          #{zone.rank} · {severityLabel(zone.severity_category)}
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-text">
                          {zone.centroid_lat.toFixed(5)}N,{" "}
                          {zone.centroid_lon.toFixed(5)}E
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-text">
                          {zone.area_ha.toFixed(1)} ha
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-text">
                          {zone.mean_severity_0_100.toFixed(0)} / 100
                        </td>
                        <td className="py-2 pr-3 text-atlas-muted">
                          {zone.contributing_indicators
                            .map(formatIndicatorPlain)
                            .join(" · ")}
                        </td>
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPixel({
                                lon: zone.centroid_lon,
                                lat: zone.centroid_lat,
                              });
                              router.push("/microscope");
                            }}
                            className="rounded border border-atlas-border px-2 py-0.5 text-[11px] font-medium text-atlas-primary hover:bg-atlas-primary/5"
                          >
                            Check Spot
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 text-xs text-atlas-muted">
                No stressed crop clusters found in this area.
              </p>
            )}
          </section>

          {/* Source & Field Notes */}
          <section
            aria-label="Provenance and scientific limitations"
            className="atlas-card grid grid-cols-1 gap-4 p-4 text-xs lg:grid-cols-2"
          >
            <div className="space-y-1.5">
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Satellite Source
              </h3>
              <p className="text-atlas-muted">
                {formatSensorName(report.provenance.sensor)} ·{" "}
                <span className="tabular-mono text-atlas-text">
                  {report.provenance.acquired_at.slice(0, 10)}
                </span>{" "}
                · {report.provenance.analysis_resolution_m} m detail
              </p>
              <details className="pt-1 text-[11px] text-atlas-muted">
                <summary className="cursor-pointer font-semibold text-atlas-primary">
                  All Technical Scores &amp; Source Details
                </summary>
                <div className="mt-1.5 space-y-1">
                  <p className="tabular-mono break-all">
                    {report.provenance.scene_id} · {report.provenance.crs} ·{" "}
                    {report.provenance.band_count} bands · Pipeline{" "}
                    {report.provenance.pipeline_version}
                  </p>
                  <p>
                    Area method: {ab.area_calculation_method} · Reconciled:{" "}
                    {ab.reconciliation_ok ? "Yes" : "No"}
                  </p>
                  <p>
                    {report.provenance.sensor === "landsat"
                      ? "Common Score Weights (Landsat): NDVI 35.7% · NDMI 35.7% · SAM 28.6% (no red-edge band)."
                      : "Common Score Weights: NDVI 25% · NDRE 30% · NDMI 25% · SAM 20%."}
                  </p>
                </div>
              </details>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Field Notes
              </h3>
              <ul className="list-disc space-y-1 pl-4 text-atlas-muted">
                {report.field_verification_guidance.map((g, i) => (
                  <li key={`g-${i}`}>{g}</li>
                ))}
                {report.scientific_caveats.map((c, i) => (
                  <li key={`c-${i}`}>{c}</li>
                ))}
              </ul>
            </div>
          </section>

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
        </>
        );
      })() : (
        !loadingReport && (
          <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-5 text-xs">
            <p className="font-medium text-atlas-text">
              No satellite image selected
            </p>
            <p className="mt-1 text-atlas-muted">
              Choose a ready image above to view crop totals and download reports.
            </p>
            <Link
              href="/explorer"
              className="mt-3 inline-flex rounded-lg border border-atlas-primary bg-atlas-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-atlas-primary/90"
            >
              Go to Data Explorer
            </Link>
          </section>
        )
      )}
      </div>
    </div>
  );
}
