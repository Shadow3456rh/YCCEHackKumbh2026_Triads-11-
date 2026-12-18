"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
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

          <div className="flex flex-wrap items-center gap-2">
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
  );
}
