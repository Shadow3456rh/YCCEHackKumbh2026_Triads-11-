"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { ApiError } from "@/lib/api/client";
import {
  exportDistrictReport,
  generateDistrictReport,
  type DistrictReportResponse,
  type ReportExportFormat,
  type ReportScopeType,
} from "@/lib/api/reports";
import { formatMetric, SEVERITY_COLORS, severityLabel } from "@/lib/formatters";
import { useAtlas } from "@/lib/state/atlas-context";

export function DistrictReportsView() {
  const router = useRouter();
  const {
    selectedRegion,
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
            err instanceof ApiError
              ? `${err.errorCode ?? "REPORT_ERROR"}: ${err.message}`
              : err instanceof Error
                ? err.message
                : "Report aggregation failed",
          );
          setLoadingReport(false);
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
      setExportStatus(`Downloaded ${filename} (${blob.size.toLocaleString()} bytes).`);
    } catch (err) {
      setExportError(
        err instanceof ApiError
          ? `${err.errorCode ?? "EXPORT_ERROR"}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Export failed",
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const sortedScenes = [...scenes].sort((a, b) =>
    b.acquired_at.localeCompare(a.acquired_at),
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
    <div className="space-y-4">
      {/* Scope & Export Controls */}
      <section
        aria-label="Reporting scope and deterministic exports"
        className="space-y-3 rounded-atlas border border-atlas-border bg-atlas-surface p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 text-xs">
            <h2 className="font-heading text-base font-semibold text-atlas-text">
              {selectedRegion
                ? `${selectedRegion.label} (${selectedRegion.stateName})`
                : "AOI & District Impact Report"}
            </h2>
            <p className="text-atlas-muted">
              Aggregated strictly from normalized satellite cubes and explainable
              confounder masks. Priority zones are computed from spatial stress
              clusters.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["pdf", "csv", "json"] as ReportExportFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                disabled={!report || exportingFormat !== null}
                onClick={() => void handleExport(fmt)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-atlas-primary bg-atlas-surface px-3 py-1.5 text-xs font-medium text-atlas-primary transition-colors hover:bg-atlas-primary/5 disabled:border-atlas-border disabled:text-atlas-muted disabled:opacity-60"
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
            <span className="text-atlas-muted">Target Scene</span>
            <select
              aria-label="Report target scene"
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
            >
              <option value="">Select a prepared scene</option>
              {sortedScenes.map((scene) => (
                <option key={scene.scene_id} value={scene.scene_id}>
                  {scene.acquired_at.slice(0, 10)} · {scene.sensor.toUpperCase()}{" "}
                  · {scene.source_item_id}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-atlas-muted">Geometry Scope</span>
            <select
              aria-label="Report geometry scope"
              value={scopeType}
              onChange={(e) =>
                setScopeType(e.target.value as ReportScopeType)
              }
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
            >
              <option value="user_aoi">User-Selected AOI</option>
              <option value="farm_polygon">Farm Polygon</option>
              <option value="verified_district">Verified District Boundary</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-atlas-muted">Region / District Label</span>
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
              <span className="text-atlas-muted">Verified Boundary Source</span>
              <input
                type="text"
                aria-label="Verified boundary source"
                placeholder="e.g. LGD Census / GeoBoundaries v6"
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
          title="Aggregating clipped area denominators & priority zones"
          detail="Running deterministic offline geospatial summary over normalized reflectance cubes."
        />
      )}

      {reportError && (
        <StatusBanner title="Report aggregation error" detail={reportError} />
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
          <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-atlas-text">
                Executive Action Brief ({report.provenance.generator_mode})
              </span>
              <span className="tabular-mono text-[11px] text-atlas-muted">
                {report.report_id} · Computed in {report.timing_ms.toFixed(1)} ms
              </span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-atlas-text">
              {report.headline_summary}
            </p>
          </section>

          {/* Exact Area & Denominator Cards */}
          <section
            aria-label="Zonal denominators and area reconciliation"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <div className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs">
              <p className="text-atlas-muted">Analyzed Agricultural Area</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.analyzed_agricultural_area_ha.toFixed(1)} ha
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                {ab.eligible_pixels.toLocaleString()} /{" "}
                {ab.total_clipped_pixels.toLocaleString()} eligible px (
                {ab.eligible_coverage_pct_of_observed.toFixed(1)}%)
              </p>
            </div>

            <div className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs">
              <p className="text-atlas-muted">Potential Stress Area</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.total_potential_stress_area_ha.toFixed(1)} ha
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                {ab.potential_stress_pct_of_eligible.toFixed(1)}% of eligible ·
                Severe: {ab.severe_stress_area_ha.toFixed(1)} ha
              </p>
            </div>

            <div className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs">
              <p className="text-atlas-muted">Valid vs Excluded Coverage</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.usable_coverage_pct_of_observed.toFixed(1)}% valid
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                {ab.excluded_or_unknown_area_ha.toFixed(1)} ha excluded (
                {ab.excluded_pixels.toLocaleString()} px)
              </p>
            </div>

            <div className="rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs">
              <p className="text-atlas-muted">Region &amp; Unobserved Extent</p>
              <p className="tabular-mono mt-1.5 font-heading text-lg font-semibold text-atlas-text">
                {ab.total_region_area_ha.toFixed(1)} ha total
              </p>
              <p className="tabular-mono mt-1 text-atlas-muted">
                Outside scene: {ab.unobserved_outside_scene_area_ha.toFixed(1)}{" "}
                ha · {ab.reconciliation_ok ? "Reconciled" : "Check"}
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
                  Same-Sensor Date-to-Date Change (
                  {report.temporal_delta.baseline_acquired_at.slice(0, 10)} →{" "}
                  {report.temporal_delta.target_acquired_at.slice(0, 10)} UTC)
                </h3>
                <span className="tabular-mono text-atlas-muted">
                  {report.temporal_delta.common_eligible_pixels.toLocaleString()}{" "}
                  common px · {report.temporal_delta.days_between}d interval
                </span>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded border border-atlas-border bg-atlas-bg/50 p-2">
                  <span className="text-atlas-muted">Mean ΔNDVI</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(report.temporal_delta.mean_delta_ndvi, 4)}
                  </p>
                </div>
                <div className="rounded border border-atlas-border bg-atlas-bg/50 p-2">
                  <span className="text-atlas-muted">Mean ΔNDRE</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(report.temporal_delta.mean_delta_ndre, 4)}
                  </p>
                </div>
                <div className="rounded border border-atlas-border bg-atlas-bg/50 p-2">
                  <span className="text-atlas-muted">Mean ΔNDMI</span>
                  <p className="tabular-mono mt-0.5 font-semibold text-atlas-text">
                    {formatMetric(report.temporal_delta.mean_delta_ndmi, 4)}
                  </p>
                </div>
                <div className="rounded border border-atlas-border bg-atlas-bg/50 p-2">
                  <span className="text-atlas-muted">Mean ΔSeverity</span>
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
                Severity Distribution ({ab.analyzed_agricultural_area_ha.toFixed(1)} ha
                Eligible)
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
                          {item.areaHa.toFixed(1)} ha ·{" "}
                          {item.count.toLocaleString()} px ({pct.toFixed(1)}%)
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
                Confounder Masking vs Single-Band Baseline
              </h3>
              <p className="mt-1 text-xs text-atlas-muted">
                Unmasked naive red-band comparator flagged{" "}
                <span className="tabular-mono text-atlas-text">
                  {report.naive_baseline_flagged_pixels.toLocaleString()}
                </span>{" "}
                pixels inside this region.
              </p>

              {exclusionEntries.length > 0 ? (
                <dl className="mt-3 space-y-2 text-xs">
                  {exclusionEntries.map(([reason, count]) => (
                    <div
                      key={reason}
                      className="flex items-center justify-between border-b border-atlas-border pb-1.5"
                    >
                      <dt className="text-atlas-muted">
                        {reason.replaceAll("_", " ")}
                      </dt>
                      <dd className="tabular-mono text-atlas-text">
                        {count.toLocaleString()} px (
                        {(count * ab.pixel_area_ha).toFixed(1)} ha)
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="mt-2 text-xs text-atlas-muted">
                  Zero pixels excluded inside clipped boundary.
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
                Spatially Derived Priority Inspection Zones (
                {report.priority_zones.length})
              </h3>
              <span className="text-[11px] text-atlas-muted">
                Derived dynamically from connected stress clusters; click to
                open coordinate in Microscope.
              </span>
            </div>

            {report.priority_zones.length > 0 ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-atlas-border text-[11px] uppercase tracking-wider text-atlas-muted">
                      <th className="py-2 pr-3">Zone</th>
                      <th className="py-2 pr-3">Centroid (WGS84)</th>
                      <th className="py-2 pr-3">Area</th>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">NDVI / NDRE / NDMI</th>
                      <th className="py-2 pr-3">Indicators</th>
                      <th className="py-2">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.priority_zones.map((zone) => (
                      <tr
                        key={zone.zone_id}
                        className="border-b border-atlas-border/60"
                      >
                        <td className="tabular-mono py-2 pr-3 font-medium text-atlas-text">
                          #{zone.rank} ({zone.severity_category})
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-text">
                          {zone.centroid_lat.toFixed(5)}N,{" "}
                          {zone.centroid_lon.toFixed(5)}E
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-text">
                          {zone.area_ha.toFixed(1)} ha
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-text">
                          {zone.mean_severity_0_100.toFixed(1)} /{" "}
                          {zone.max_severity_0_100.toFixed(1)}
                        </td>
                        <td className="tabular-mono py-2 pr-3 text-atlas-muted">
                          {formatMetric(zone.mean_ndvi, 2)} /{" "}
                          {formatMetric(zone.mean_ndre, 2)} /{" "}
                          {formatMetric(zone.mean_ndmi, 2)}
                        </td>
                        <td className="py-2 pr-3 text-atlas-muted">
                          {zone.contributing_indicators.join("; ")}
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
                            Microscope
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 text-xs text-atlas-muted">
                No contiguous mild-to-severe clusters found within the current
                clipped extent.
              </p>
            )}
          </section>

          {/* Provenance & Scientific Caveats */}
          <section
            aria-label="Provenance and scientific limitations"
            className="grid grid-cols-1 gap-4 rounded-atlas border border-atlas-border bg-atlas-surface p-4 text-xs lg:grid-cols-2"
          >
            <div className="space-y-1.5">
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Provenance &amp; Sensor Context
              </h3>
              <p className="tabular-mono text-atlas-muted">
                Scene: {report.provenance.scene_id} · Collection:{" "}
                {report.provenance.collection_id}
              </p>
              <p className="tabular-mono text-atlas-muted">
                Acquired: {report.provenance.acquired_at} · Grid:{" "}
                {report.provenance.crs} @{" "}
                {report.provenance.analysis_resolution_m} m
              </p>
              <p className="tabular-mono text-atlas-muted">
                Wavelengths: {report.provenance.wavelength_range_nm[0]}–
                {report.provenance.wavelength_range_nm[1]} nm (
                {report.provenance.band_count} bands) · Config:{" "}
                {report.provenance.config_version}
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-heading text-sm font-semibold text-atlas-text">
                Field Verification &amp; Caveats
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
        </>
      ) : (
        !loadingReport && (
          <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-5 text-xs">
            <p className="font-medium text-atlas-text">
              No analyzed scene selected
            </p>
            <p className="mt-1 text-atlas-muted">
              Select a prepared scene above (or prepare one in Data Explorer) to
              aggregate area breakdowns, priority zones, and PDF/CSV/JSON
              exports.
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
