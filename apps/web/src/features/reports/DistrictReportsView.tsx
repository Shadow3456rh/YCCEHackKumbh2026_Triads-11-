"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Printer } from "lucide-react";
import { IntelligenceCard } from "@/components/feedback/IntelligenceCard";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { postAnalysisIntelligence } from "@/lib/api/runtime";
import type { SceneIntelligenceResponse } from "@/lib/api/types";
import {
  exportDistrictReport,
  generateDistrictReport,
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

  useEffect(() => {
    if (selectedRegion) {
      setScopeName(selectedRegion.label);
    }
  }, [selectedRegion]);

  const requestPayload = useMemo(() => {
    if (!selectedSceneId) return null;
    return {
      scene_id: selectedSceneId,
      aoi: selectedRegion ? { bbox: selectedRegion.bbox } : null,
      scope_type: scopeType,
      scope_name: scopeName.trim() || "Selected Analysis AOI",
      boundary_source:
        scopeType === "verified_district" ? boundarySource.trim() || null : null,
      top_k_zones: 5,
      use_llm_wording: false,
    };
  }, [selectedSceneId, selectedRegion, scopeType, scopeName, boundarySource]);

  useEffect(() => {
    if (!requestPayload) {
      setReport(null);
      setReportError(null);
      setLoadingReport(false);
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

    void generateDistrictReport(requestPayload, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setReport(res);
          setLoadingReport(false);
        }
      })
      .catch((err) => {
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

    setLoadingIntelligence(true);
    void postAnalysisIntelligence(
      {
        scene_id: requestPayload.scene_id,
        aoi: requestPayload.aoi,
        max_clusters: 5,
      },
      controller.signal,
    )
      .then((intelRes) => {
        if (!controller.signal.aborted) {
          setIntelligence(intelRes);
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
  }, [requestPayload]);

  const handleExport = async (format: ReportExportFormat) => {
    if (!requestPayload) return;
    setExportingFormat(format);
    setExportError(null);
    setExportStatus(null);
    try {
      const { blob, filename } = await exportDistrictReport(
        requestPayload,
        format,
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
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
      {showPrintSheet && report && ab && (
        <article
          aria-label="Printable crop health report"
          className="space-y-4 bg-white p-2 text-xs text-[#142033]"
        >
          {/* Print Header */}
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#2457D6] pb-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-[#2457D6]">
                SpectraEarth · Orbital Planet Health Monitor
              </p>
              <h1 className="mt-0.5 font-heading text-xl font-bold text-[#142033]">
                Agricultural Crop Health Report
              </h1>
              <p className="mt-0.5 text-xs text-[#4B5B70]">
                {report.scope_name} ·{" "}
                {report.scope_type === "verified_district"
                  ? "District Boundary"
                  : report.scope_type === "farm_polygon"
                    ? "Farm Boundary"
                    : "Selected Area"}
                {report.boundary_source ? ` (${report.boundary_source})` : ""}
              </p>
            </div>
            <div className="text-right text-[10px] text-[#4B5B70]">
              <p className="tabular-mono font-semibold text-[#142033]">
                ID: {report.report_id}
              </p>
              <p className="tabular-mono">
                Image Date: {report.provenance.acquired_at.slice(0, 10)}
              </p>
              <p className="tabular-mono">
                Generated: {report.generated_at.slice(0, 19).replace("T", " ")} UTC
              </p>
              <p className="tabular-mono">
                Bounds: {report.aoi_bbox_wgs84.map((n) => n.toFixed(4)).join(", ")}
              </p>
            </div>
          </div>

          {/* Executive Summary */}
          <div className="atlas-print-avoid-break rounded-xl border border-[#DCE3EB] bg-[#F6F9FD] p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#2457D6]">
              Executive Summary
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#142033]">
              {report.headline_summary}
            </p>
          </div>

          {/* Area Reconciliation Table */}
          <div className="atlas-print-avoid-break space-y-1.5">
            <h2 className="font-heading text-sm font-semibold text-[#142033]">
              1. Area Reconciliation &amp; Crop Health Breakdown
            </h2>
            <table className="w-full border-collapse border border-[#DCE3EB] text-[11px]">
              <thead className="bg-[#F1F4F8] text-left">
                <tr>
                  <th className="border border-[#DCE3EB] px-2.5 py-1.5 font-semibold">Metric</th>
                  <th className="border border-[#DCE3EB] px-2.5 py-1.5 font-semibold">Area / Value</th>
                  <th className="border border-[#DCE3EB] px-2.5 py-1.5 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1">Total Region Area</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1 font-medium">{ab.total_region_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">Unobserved outside scene: {ab.unobserved_outside_scene_area_ha.toFixed(1)} ha</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1">Observed Inside Scene</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1 font-medium">{ab.observed_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{ab.total_clipped_pixels.toLocaleString()} pixels · {ab.usable_coverage_pct_of_observed.toFixed(1)}% clear sky</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 font-medium">Analyzed Eligible Cropland</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1 font-semibold">{ab.analyzed_agricultural_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{ab.eligible_pixels.toLocaleString()} px ({ab.eligible_coverage_pct_of_observed.toFixed(1)}% of observed)</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#2E7D32] font-medium">Healthy Crop Area</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1">{ab.healthy_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{(report.severity_counts.healthy ?? 0).toLocaleString()} px</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#9A7400] font-medium">Mild Stress Area</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1">{ab.mild_stress_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{(report.severity_counts.mild ?? 0).toLocaleString()} px</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#B45309] font-medium">Moderate Stress Area</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1">{ab.moderate_stress_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{(report.severity_counts.moderate ?? 0).toLocaleString()} px</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#B83232] font-medium">High Stress Area</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1 font-semibold">{ab.severe_stress_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{(report.severity_counts.severe ?? 0).toLocaleString()} px ({ab.severe_stress_pct_of_eligible.toFixed(1)}% of eligible)</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 font-medium">Total Potential Stress Area</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1 font-semibold">{ab.total_potential_stress_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{ab.potential_stress_pct_of_eligible.toFixed(1)}% of eligible cropland</td>
                </tr>
                <tr>
                  <td className="border border-[#DCE3EB] px-2.5 py-1">Excluded / Masked Non-Crop</td>
                  <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1">{ab.excluded_or_unknown_area_ha.toFixed(1)} ha</td>
                  <td className="border border-[#DCE3EB] px-2.5 py-1 text-[#4B5B70]">{ab.excluded_pixels.toLocaleString()} px · Reconciled: {ab.reconciliation_ok ? "Yes" : "No"}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Cloud Mask & Confounder Exclusions */}
          <div className="atlas-print-avoid-break space-y-1.5">
            <h2 className="font-heading text-sm font-semibold text-[#142033]">
              2. Cloud Masking &amp; Confounder Exclusions
            </h2>
            <p className="text-[11px] text-[#4B5B70]">
              Unmasked naive single-band red thresholding alone would have flagged{" "}
              <strong className="tabular-mono text-[#142033]">
                {report.naive_baseline_flagged_pixels.toLocaleString()}
              </strong>{" "}
              pixels inside this region.
            </p>
            {intelligence && (
              <p className="text-[11px] text-[#142033]">
                Mask layer: <strong>{intelligence.cloud_mask.mask_layer_used}</strong> — Clear sky{" "}
                <strong>{intelligence.cloud_mask.clear_sky_pct.toFixed(1)}%</strong> · Clouds{" "}
                <strong>{intelligence.cloud_mask.cloud_masked_pct.toFixed(1)}%</strong> · Shadows{" "}
                <strong>{intelligence.cloud_mask.shadow_masked_pct.toFixed(1)}%</strong> · Soil/Roof/Water/Other{" "}
                <strong>{intelligence.cloud_mask.other_excluded_pct.toFixed(1)}%</strong>.
              </p>
            )}
            {exclusionEntries.length > 0 && (
              <table className="w-full border-collapse border border-[#DCE3EB] text-[11px]">
                <thead className="bg-[#F1F4F8] text-left">
                  <tr>
                    <th className="border border-[#DCE3EB] px-2.5 py-1 font-semibold">Exclusion Reason</th>
                    <th className="border border-[#DCE3EB] px-2.5 py-1 font-semibold">Pixels Excluded</th>
                    <th className="border border-[#DCE3EB] px-2.5 py-1 font-semibold">Approx Area (ha)</th>
                  </tr>
                </thead>
                <tbody>
                  {exclusionEntries.map(([code, cnt]) => (
                    <tr key={`pr-ex-${code}`}>
                      <td className="border border-[#DCE3EB] px-2.5 py-1">{formatExclusionLabel(code)} ({code})</td>
                      <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1">{cnt.toLocaleString()}</td>
                      <td className="tabular-mono border border-[#DCE3EB] px-2.5 py-1">{(cnt * ab.pixel_area_ha).toFixed(2)} ha</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Date-to-Date Temporal Change */}
          {report.temporal_delta && (
            <div className="atlas-print-avoid-break space-y-1.5">
              <h2 className="font-heading text-sm font-semibold text-[#142033]">
                3. Date-to-Date Change Over Time
              </h2>
              <p className="text-[11px] text-[#4B5B70]">
                Baseline <strong className="tabular-mono text-[#142033]">{report.temporal_delta.baseline_acquired_at.slice(0, 10)}</strong> → Target{" "}
                <strong className="tabular-mono text-[#142033]">{report.temporal_delta.target_acquired_at.slice(0, 10)}</strong> ({report.temporal_delta.days_between} days,{" "}
                {report.temporal_delta.common_eligible_pixels.toLocaleString()} matched clear pixels).
                {" "}ΔNDVI: <strong>{formatMetric(report.temporal_delta.mean_delta_ndvi, 3)}</strong> ·
                {" "}ΔNDRE: <strong>{formatMetric(report.temporal_delta.mean_delta_ndre, 3)}</strong> ·
                {" "}ΔNDMI: <strong>{formatMetric(report.temporal_delta.mean_delta_ndmi, 3)}</strong> ·
                {" "}ΔStress: <strong>{formatMetric(report.temporal_delta.mean_delta_severity_0_100, 1)} pts</strong>.
              </p>
            </div>
          )}

          {/* Priority Inspection Zones */}
          <div className="atlas-print-avoid-break space-y-1.5">
            <h2 className="font-heading text-sm font-semibold text-[#142033]">
              {report.temporal_delta ? "4" : "3"}. Priority Inspection Zones ({report.priority_zones.length})
            </h2>
            {report.priority_zones.length > 0 ? (
              <table className="w-full border-collapse border border-[#DCE3EB] text-[10px]">
                <thead className="bg-[#F1F4F8] text-left">
                  <tr>
                    <th className="border border-[#DCE3EB] px-2 py-1">Zone</th>
                    <th className="border border-[#DCE3EB] px-2 py-1">Centroid (WGS84)</th>
                    <th className="border border-[#DCE3EB] px-2 py-1">Area</th>
                    <th className="border border-[#DCE3EB] px-2 py-1">Mean / Max Stress</th>
                    <th className="border border-[#DCE3EB] px-2 py-1">NDVI / NDRE / NDMI</th>
                    <th className="border border-[#DCE3EB] px-2 py-1">Key Signals &amp; Action</th>
                  </tr>
                </thead>
                <tbody>
                  {report.priority_zones.map((z) => (
                    <tr key={`pr-z-${z.zone_id}`}>
                      <td className="border border-[#DCE3EB] px-2 py-1 font-semibold">#{z.rank} ({z.severity_category})</td>
                      <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{z.centroid_lat.toFixed(5)}N, {z.centroid_lon.toFixed(5)}E</td>
                      <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{z.area_ha.toFixed(1)} ha</td>
                      <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{z.mean_severity_0_100.toFixed(1)} / {z.max_severity_0_100.toFixed(1)}</td>
                      <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{formatMetric(z.mean_ndvi, 2)} / {formatMetric(z.mean_ndre, 2)} / {formatMetric(z.mean_ndmi, 2)}</td>
                      <td className="border border-[#DCE3EB] px-2 py-1">{z.contributing_indicators.map(formatIndicatorPlain).join(", ")} — {z.recommended_action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-[11px] text-[#4B5B70]">No contiguous mild-to-severe stress clusters met reporting threshold.</p>
            )}
          </div>

          {/* ML Field Forecast & Clustering */}
          {intelligence && (
            <div className="atlas-print-avoid-break space-y-1.5">
              <h2 className="font-heading text-sm font-semibold text-[#142033]">
                ML Field Risk Forecast &amp; Spatial-Spectral Clusters (Provisional)
              </h2>
              <p className="text-[11px] text-[#142033]">{intelligence.headline}</p>
              <p className="text-[10px] text-[#4B5B70]">
                Model: {intelligence.ml_model.model_name} ({intelligence.ml_model.model_version}) · Validation:{" "}
                <span className="tabular-mono">{intelligence.ml_model.validation_status}</span> · Seed:{" "}
                <span className="tabular-mono">{intelligence.ml_model.seed}</span> · Silhouette:{" "}
                <span className="tabular-mono">{intelligence.ml_model.silhouette_score ?? "—"}</span>
              </p>
              {intelligence.clusters.length > 0 && (
                <table className="w-full border-collapse border border-[#DCE3EB] text-[10px]">
                  <thead className="bg-[#F1F4F8] text-left">
                    <tr>
                      <th className="border border-[#DCE3EB] px-2 py-1">Cluster</th>
                      <th className="border border-[#DCE3EB] px-2 py-1">Risk</th>
                      <th className="border border-[#DCE3EB] px-2 py-1">Area</th>
                      <th className="border border-[#DCE3EB] px-2 py-1">Health / Risk</th>
                      <th className="border border-[#DCE3EB] px-2 py-1">Main Driver</th>
                      <th className="border border-[#DCE3EB] px-2 py-1">Centroid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {intelligence.clusters.map((c) => (
                      <tr key={`pr-cl-${c.zone_id}`}>
                        <td className="border border-[#DCE3EB] px-2 py-1 font-medium">#{c.rank} {c.cluster_label}</td>
                        <td className="border border-[#DCE3EB] px-2 py-1 capitalize">{c.risk_level}</td>
                        <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{c.area_ha.toFixed(1)} ha</td>
                        <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{c.mean_health_score_0_100.toFixed(0)} / {c.ml_risk_score_0_100.toFixed(0)}</td>
                        <td className="border border-[#DCE3EB] px-2 py-1">{c.dominant_driver}</td>
                        <td className="tabular-mono border border-[#DCE3EB] px-2 py-1">{c.centroid_lat.toFixed(4)}N, {c.centroid_lon.toFixed(4)}E</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* Full Technical Provenance */}
          <div className="atlas-print-avoid-break space-y-1 rounded-xl border border-[#DCE3EB] p-3 text-[10px]">
            <h2 className="font-heading text-xs font-semibold text-[#142033]">
              Satellite Source &amp; Technical Provenance
            </h2>
            <p className="tabular-mono break-all text-[#4B5B70]">
              Scene ID: {report.provenance.scene_id} | Collection: {report.provenance.collection_id} | Source Item: {report.provenance.source_item_id}
            </p>
            <p className="text-[#4B5B70]">
              Sensor: {formatSensorName(report.provenance.sensor)} ({report.provenance.product} v{report.provenance.version}) · Mode: {report.provenance.acquisition_mode} · CRS: {report.provenance.crs} · Analysis Grid: {report.provenance.analysis_resolution_m} m
            </p>
            <p className="text-[#4B5B70]">
              Bands: {report.provenance.band_count} ({report.provenance.wavelength_range_nm[0].toFixed(0)}–{report.provenance.wavelength_range_nm[1].toFixed(0)} nm) · Pipeline: {report.provenance.pipeline_version} · Science Config: {report.provenance.config_version} · Area Method: {ab.area_calculation_method}
            </p>
            <p className="text-[#4B5B70]">
              {report.provenance.sensor === "landsat"
                ? "Common Score Weights (Landsat — no Red-Edge): NDVI 35.7% · NDMI 35.7% · SAM 28.6%."
                : "Common Score Weights: NDVI 25.0% · NDRE 30.0% · NDMI 25.0% · SAM 20.0%."}
            </p>
            <p className="tabular-mono text-[#4B5B70]">
              Acquired: {report.provenance.acquired_at} | Ingested: {report.provenance.ingested_at}
            </p>
          </div>

          {/* Field Guidance & Scientific Caveats */}
          <div className="atlas-print-avoid-break space-y-1 text-[10px]">
            <h2 className="font-heading text-xs font-semibold text-[#142033]">
              Field Verification Guidance &amp; Scientific Limitations
            </h2>
            <ul className="list-disc space-y-0.5 pl-4 text-[#4B5B70]">
              {report.field_verification_guidance.map((g, i) => (
                <li key={`prg-${i}`}>{g}</li>
              ))}
              {report.scientific_caveats.map((c, i) => (
                <li key={`prc-${i}`}>{c}</li>
              ))}
            </ul>
          </div>

          <p className="border-t border-[#DCE3EB] pt-2 text-center text-[9px] text-[#64748B]">
            Generated deterministically offline by SpectraEarth · Provisional satellite reflectance indicators only — confirm conditions physically in the field before agronomic intervention.
          </p>
        </article>
      )}

      {/* Interactive Screen Report View (hidden while printing) */}
      <div className={showPrintSheet ? "hidden" : "space-y-4 print:hidden"}>
      {/* Scope & Export Controls */}
      <section
        aria-label="Reporting scope and deterministic exports"
        className="atlas-card space-y-3 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 text-xs">
            <h2 className="font-heading text-base font-semibold text-atlas-text">
              Crop Health Report · {formatSensorName(selectedSensor)}
            </h2>
            <p className="text-atlas-muted">
              Crop area totals, health breakdown, and top spots to check.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              disabled={!report}
              onClick={handlePrintReport}
              className="inline-flex items-center gap-1.5 rounded-full bg-atlas-primary px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-atlas-primary/90 disabled:bg-atlas-border disabled:text-atlas-muted disabled:opacity-60"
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
                className="inline-flex items-center gap-1.5 rounded-full border border-atlas-primary bg-atlas-skyTint px-3.5 py-1.5 text-xs font-medium text-atlas-primary transition-colors hover:bg-atlas-primary hover:text-white disabled:border-atlas-border disabled:bg-atlas-surface disabled:text-atlas-muted disabled:opacity-60"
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

        <div className="grid grid-cols-1 gap-2.5 border-t border-atlas-border pt-3 text-xs sm:grid-cols-4">
          <label className="space-y-1">
            <span className="text-atlas-muted">Satellite Image</span>
            <select
              aria-label="Report target scene"
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
            >
              <option value="">Choose a ready image</option>
              {sortedScenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {formatSceneOptionLabel(scene)}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-atlas-muted">Area Type</span>
            <select
              aria-label="Report geometry scope"
              value={scopeType}
              onChange={(e) =>
                setScopeType(e.target.value as ReportScopeType)
              }
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
            >
              <option value="user_aoi">Selected Area</option>
              <option value="farm_polygon">Farm Boundary</option>
              <option value="verified_district">District Boundary</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-atlas-muted">Area Name</span>
            <input
              type="text"
              aria-label="Region label"
              value={scopeName}
              onChange={(e) => setScopeName(e.target.value)}
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
            />
          </label>

          {scopeType === "verified_district" && (
            <label className="space-y-1">
              <span className="text-atlas-muted">Boundary Source</span>
              <input
                type="text"
                aria-label="Verified boundary source"
                placeholder="e.g. Census District Map"
                value={boundarySource}
                onChange={(e) => setBoundarySource(e.target.value)}
                className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
              />
            </label>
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

      {report && ab ? (
        <>
          <section className="atlas-soft-panel p-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-atlas-primary">
                Field Summary · Common Health Score
              </span>
              <span className="tabular-mono rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-atlas-primary">
                {Math.max(0, Math.round(100 - ab.potential_stress_pct_of_eligible))} / 100
              </span>
            </div>
            <p className="mt-2 text-sm font-semibold leading-relaxed text-atlas-text">
              {ab.analyzed_agricultural_area_ha.toFixed(1)} ha of cropland checked —{" "}
              {ab.total_potential_stress_area_ha.toFixed(1)} ha shows stress and{" "}
              {ab.severe_stress_area_ha.toFixed(1)} ha needs priority inspection.
            </p>
            <p className="mt-1 text-xs text-atlas-muted">
              {report.headline_summary}
            </p>
            <p className="tabular-mono mt-1.5 text-[10px] text-atlas-muted">
              Ready in {report.timing_ms.toFixed(0)} ms
            </p>
          </section>

          {/* Exact Area & Denominator Cards */}
          <section
            aria-label="Zonal denominators and area reconciliation"
            className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
          >
            <div className="atlas-card bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-4 text-xs">
              <p className="text-atlas-muted">Crop Area Checked</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.analyzed_agricultural_area_ha.toFixed(1)} ha
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                {ab.eligible_coverage_pct_of_observed.toFixed(1)}% of clear land
              </p>
            </div>

            <div className="atlas-card bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-4 text-xs">
              <p className="text-atlas-muted">Stressed Crop Area</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.total_potential_stress_area_ha.toFixed(1)} ha
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                {ab.potential_stress_pct_of_eligible.toFixed(1)}% of crop · High stress{" "}
                {ab.severe_stress_area_ha.toFixed(1)} ha
              </p>
            </div>

            <div className="atlas-card bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-4 text-xs">
              <p className="text-atlas-muted">Clear Sky Land</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.usable_coverage_pct_of_observed.toFixed(1)}% clear
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                {ab.excluded_or_unknown_area_ha.toFixed(1)} ha skipped
              </p>
            </div>

            <div className="atlas-card bg-[linear-gradient(180deg,#FFFFFF_0%,#F4F8FF_100%)] p-4 text-xs">
              <p className="text-atlas-muted">Total Selected Area</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.total_region_area_ha.toFixed(1)} ha
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                Outside image: {ab.unobserved_outside_scene_area_ha.toFixed(1)} ha
              </p>
            </div>
          </section>

          {/* Temporal delta if available */}
          {report.temporal_delta && (
            <section
              aria-label="Date-to-date change summary"
              className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs"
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
              className="rounded-atlas border border-atlas-border bg-atlas-surface p-4"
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
              className="rounded-atlas border border-atlas-border bg-atlas-surface p-4"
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
            className="rounded-atlas border border-atlas-border bg-atlas-surface p-4"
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
            className="grid grid-cols-1 gap-4 rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs lg:grid-cols-2"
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
      ) : (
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
