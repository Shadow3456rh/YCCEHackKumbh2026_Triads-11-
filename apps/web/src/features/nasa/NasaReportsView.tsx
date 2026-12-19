"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Printer } from "lucide-react";
import { IntelligenceCard } from "@/components/feedback/IntelligenceCard";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import {
  exportDistrictReport,
  generateDistrictReport,
  type DistrictReportResponse,
  type ReportExportFormat,
} from "@/lib/api/reports";
import { formatIndicatorPlain, SEVERITY_COLORS, severityLabel } from "@/lib/formatters";
import { formatExclusionLabel } from "@/lib/science/plain-language";
import { useNasaAtlas } from "./nasa-context";

export function NasaReportsView() {
  const router = useRouter();
  const {
    scenes,
    selectedSceneId,
    selectScene,
    setSelectedPixel,
    intelligence,
    loadingIntelligence,
  } = useNasaAtlas();

  const [scopeName, setScopeName] = useState("NASA EMIT Swath Analysis");
  const [report, setReport] = useState<DistrictReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ReportExportFormat | null>(null);

  const preparedEmitScenes = scenes.filter((s) => s.is_prepared);

  useEffect(() => {
    if (!selectedSceneId || !preparedEmitScenes.some((s) => s.scene_id === selectedSceneId)) {
      setReport(null);
      return;
    }
    const controller = new AbortController();
    setLoadingReport(true);
    setReportError(null);
    void generateDistrictReport(
      {
        scene_id: selectedSceneId,
        aoi: null,
        scope_type: "user_aoi",
        scope_name: scopeName.trim() || "NASA EMIT Swath Analysis",
        top_k_zones: 5,
        use_llm_wording: false,
      },
      controller.signal,
    )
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
            err instanceof Error ? err.message : "Could not generate EMIT report.",
          );
          setLoadingReport(false);
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSceneId, scopeName]);

  const handleExport = async (fmt: ReportExportFormat) => {
    if (!selectedSceneId) return;
    setExporting(fmt);
    try {
      const { blob, filename } = await exportDistrictReport(
        {
          scene_id: selectedSceneId,
          aoi: null,
          scope_type: "user_aoi",
          scope_name: scopeName.trim() || "NASA EMIT Swath Analysis",
          top_k_zones: 5,
          use_llm_wording: false,
        },
        fmt,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(null);
    }
  };

  const ab = report?.area_breakdown ?? null;

  return (
    <div className="atlas-enter space-y-4">
      <section className="atlas-card space-y-3 p-4 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-heading text-base font-semibold text-atlas-text">
              NASA EMIT L2A Hyperspectral Report
            </h2>
            <p className="text-xs text-atlas-muted">
              Full 285-band swath totals, H₂O vapor / cloud exclusions, and export options.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <button
              type="button"
              disabled={!report}
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-full bg-atlas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print Report</span>
            </button>
            {(["pdf", "csv", "json"] as ReportExportFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                disabled={!report || exporting !== null}
                onClick={() => void handleExport(fmt)}
                className="inline-flex items-center gap-1.5 rounded-full border border-atlas-primary bg-atlas-skyTint px-3.5 py-1.5 text-xs font-medium text-atlas-primary hover:bg-atlas-primary hover:text-white disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{exporting === fmt ? `Exporting…` : `Export ${fmt.toUpperCase()}`}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 border-t border-atlas-border pt-3 text-xs sm:grid-cols-2 print:hidden">
          <label className="space-y-1">
            <span className="text-atlas-muted">Prepared EMIT Granule</span>
            <select
              value={selectedSceneId ?? ""}
              onChange={(e) => selectScene(e.target.value || null)}
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5"
            >
              <option value="">Choose a prepared NASA EMIT granule</option>
              {preparedEmitScenes.map((s) => (
                <option key={s.scene_id} value={s.scene_id}>
                  {s.acquired_at.slice(0, 10)} · {s.source_item_id}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-atlas-muted">Report Label</span>
            <input
              value={scopeName}
              onChange={(e) => setScopeName(e.target.value)}
              className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5"
            />
          </label>
        </div>
      </section>

      {loadingReport && (
        <StatusBanner tone="accent" loading title="Generating NASA EMIT report" />
      )}
      {reportError && (
        <StatusBanner title="Report unavailable" detail={reportError} />
      )}

      {report && ab ? (
        <>
          <section className="atlas-card space-y-3 p-4 text-xs">
            <p className="font-heading text-sm font-semibold text-atlas-text">
              {report.headline_summary}
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="atlas-soft-panel p-3">
                <p className="text-[11px] text-atlas-muted">Analyzed Cropland</p>
                <p className="tabular-mono mt-0.5 text-base font-bold">{ab.analyzed_agricultural_area_ha.toFixed(1)} ha</p>
              </div>
              <div className="atlas-soft-panel p-3">
                <p className="text-[11px] text-atlas-muted">Total Stressed</p>
                <p className="tabular-mono mt-0.5 text-base font-bold">{ab.total_potential_stress_area_ha.toFixed(1)} ha</p>
              </div>
              <div className="atlas-soft-panel p-3">
                <p className="text-[11px] text-atlas-muted">Clear Sky Coverage</p>
                <p className="tabular-mono mt-0.5 text-base font-bold">{ab.usable_coverage_pct_of_observed.toFixed(1)}%</p>
              </div>
              <div className="atlas-soft-panel p-3">
                <p className="text-[11px] text-atlas-muted">Bands / Grid</p>
                <p className="tabular-mono mt-0.5 text-base font-bold">{report.provenance.band_count} / {report.provenance.analysis_resolution_m}m</p>
              </div>
            </div>
          </section>

          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="atlas-card space-y-2.5 p-4 text-xs">
              <h3 className="font-heading text-sm font-semibold">Severity Distribution</h3>
              {(["severe", "moderate", "mild", "healthy"] as const).map((k) => {
                const count = report.severity_counts[k] ?? 0;
                const pct = ab.eligible_pixels > 0 ? (count / ab.eligible_pixels) * 100 : 0;
                return (
                  <div key={k} className="space-y-1">
                    <div className="flex justify-between">
                      <span>{severityLabel(k)}</span>
                      <span className="tabular-mono text-atlas-muted">{pct.toFixed(1)}% ({count.toLocaleString()} px)</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-atlas-skySoft">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: SEVERITY_COLORS[k] }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="atlas-card space-y-2 p-4 text-xs">
              <h3 className="font-heading text-sm font-semibold">Quality &amp; Confounder Exclusions</h3>
              {Object.entries(report.exclusion_reason_counts).map(([code, cnt]) => (
                <div key={code} className="flex justify-between border-b border-atlas-border/50 pb-1">
                  <span>{formatExclusionLabel(code)}</span>
                  <span className="tabular-mono text-atlas-muted">{cnt.toLocaleString()} px</span>
                </div>
              ))}
            </div>
          </section>

          {report.priority_zones.length > 0 && (
            <section className="atlas-card overflow-x-auto p-4 text-xs">
              <h3 className="mb-2 font-heading text-sm font-semibold">Priority Zones</h3>
              <table className="w-full min-w-[520px] text-left">
                <thead>
                  <tr className="border-b border-atlas-border text-[11px] text-atlas-muted">
                    <th className="py-1.5 pr-3">Zone</th>
                    <th className="py-1.5 pr-3">Centroid</th>
                    <th className="py-1.5 pr-3">Area</th>
                    <th className="py-1.5 pr-3">Stress</th>
                    <th className="py-1.5 pr-3">Signals</th>
                    <th className="py-1.5 print:hidden">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-atlas-border/50">
                  {report.priority_zones.map((z) => (
                    <tr key={z.zone_id}>
                      <td className="py-1.5 pr-3 font-semibold">#{z.rank} ({z.severity_category})</td>
                      <td className="tabular-mono py-1.5 pr-3">{z.centroid_lat.toFixed(4)}N, {z.centroid_lon.toFixed(4)}E</td>
                      <td className="tabular-mono py-1.5 pr-3">{z.area_ha.toFixed(1)} ha</td>
                      <td className="tabular-mono py-1.5 pr-3">{z.mean_severity_0_100.toFixed(0)} / 100</td>
                      <td className="py-1.5 pr-3 text-atlas-muted">{z.contributing_indicators.map(formatIndicatorPlain).join(", ")}</td>
                      <td className="py-1.5 print:hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPixel({ lon: z.centroid_lon, lat: z.centroid_lat });
                            router.push("/nasa/microscope");
                          }}
                          className="rounded-full border border-atlas-border px-2.5 py-0.5 text-[11px] text-atlas-primary hover:bg-atlas-skySoft"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {(loadingIntelligence || intelligence) && (
            <IntelligenceCard
              data={intelligence}
              loading={loadingIntelligence}
              onInspectCluster={(cluster) => {
                setSelectedPixel({ lon: cluster.centroid_lon, lat: cluster.centroid_lat });
                router.push("/nasa/microscope");
              }}
            />
          )}
        </>
      ) : (
        !loadingReport && (
          <section className="atlas-card space-y-2 p-5 text-xs">
            <p className="font-semibold text-atlas-text">No prepared NASA EMIT granule yet</p>
            <p className="text-atlas-muted">
              Download and prepare a NASA EMIT NetCDF granule in NASA Data Explorer to generate reports.
            </p>
            <Link
              href="/nasa/explorer"
              className="inline-flex rounded-full bg-atlas-primary px-4 py-1.5 text-xs font-semibold text-white"
            >
              Go to NASA Data Explorer
            </Link>
          </section>
        )
      )}
    </div>
  );
}
