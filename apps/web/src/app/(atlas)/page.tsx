"use client";

import Link from "next/link";
import { useAtlas } from "@/lib/state/atlas-context";

const SUMMARY_METRICS = [
  {
    id: "analyzed-area",
    label: "Analyzed Agricultural Area",
    unit: "ha",
    reason: "No scene analyzed yet",
  },
  {
    id: "stress-area",
    label: "Potential Stress Area",
    unit: "ha",
    reason: "Awaiting prepared spectral scene",
  },
  {
    id: "severe-area",
    label: "Severe Stress Area",
    unit: "ha",
    reason: "Awaiting quality-masked classification",
  },
  {
    id: "usable-coverage",
    label: "Usable Observation Coverage",
    unit: "%",
    reason: "Cloud and mask denominator unavailable",
  },
] as const;

export default function OverviewPage() {
  const { selectedRegion, mode, selectedSceneId, selectedDate, health } =
    useAtlas();

  const backendVersion = health?.data?.pipeline_version ?? "—";
  const lastCheck = health?.checkedAt
    ? new Date(health.checkedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";

  return (
    <div className="space-y-4">
      {/* Compact observation strip */}
      <section
        aria-label="Observation context"
        className="flex flex-wrap items-center justify-between gap-3 rounded-atlas border border-atlas-border bg-atlas-surface px-4 py-3 text-xs"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div>
            <span className="text-atlas-muted">Region: </span>
            <span className="font-medium text-atlas-text">
              {selectedRegion
                ? `${selectedRegion.label} (${selectedRegion.stateName})`
                : "Select a region"}
            </span>
          </div>
          <div>
            <span className="text-atlas-muted">Mode: </span>
            <span className="font-medium capitalize text-atlas-text">
              {mode}
            </span>
          </div>
          <div>
            <span className="text-atlas-muted">Scene: </span>
            <span className="tabular-mono text-atlas-text">
              {selectedSceneId ?? "No scene selected"}
            </span>
          </div>
          <div>
            <span className="text-atlas-muted">Acquisition: </span>
            <span className="tabular-mono text-atlas-text">
              {selectedDate ?? "—"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-atlas-muted">
          <span>
            Pipeline:{" "}
            <span className="tabular-mono text-atlas-text">
              {backendVersion}
            </span>
          </span>
          <span>
            Last API check:{" "}
            <span className="tabular-mono text-atlas-text">{lastCheck}</span>
          </span>
        </div>
      </section>

      {/* Four honest summary metrics */}
      <section
        aria-label="Regional summary metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {SUMMARY_METRICS.map((metric) => (
          <div
            key={metric.id}
            className="rounded-atlas border border-atlas-border bg-atlas-surface p-4"
          >
            <p className="text-xs font-medium text-atlas-muted">
              {metric.label}
            </p>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="font-heading text-lg font-semibold text-atlas-text">
                Not analyzed
              </span>
              <span className="tabular-mono text-xs text-atlas-muted">
                — {metric.unit}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-atlas-muted">{metric.reason}</p>
          </div>
        ))}
      </section>

      {/* Main dominant map area + narrower status card */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section
          aria-label="Map workspace"
          className="flex min-h-[320px] flex-col justify-between rounded-atlas border border-atlas-border bg-atlas-surface p-5 lg:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border pb-3">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Observation Coverage &amp; Stress Map
              </h2>
              <p className="text-xs text-atlas-muted">
                True-color RGB, computed stress layers, and quality masks render
                from verified Sentinel-2 L2A and NASA EMIT L2A scenes.
              </p>
            </div>
            <span className="tabular-mono rounded border border-atlas-border bg-atlas-bg px-2 py-1 text-[11px] text-atlas-muted">
              No scene loaded
            </span>
          </div>

          <div className="my-6 flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-atlas-border bg-atlas-bg/60 p-6 text-center">
            <p className="font-heading text-sm font-semibold text-atlas-text">
              Map tiles arrive in Phases 06–07
            </p>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-atlas-muted">
              No synthetic satellite imagery or placeholder detection pins are
              displayed. Select an AOI in the header and proceed to Data Explorer
              once catalog ingestion is active.
            </p>
            <Link
              href="/explorer"
              className="mt-4 inline-flex items-center rounded-lg border border-atlas-primary bg-atlas-primary px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-atlas-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              Open Data Explorer
            </Link>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-atlas-border pt-3 text-xs text-atlas-muted">
            <span>
              AOI Bounds:{" "}
              <span className="tabular-mono text-atlas-text">
                {selectedRegion ? selectedRegion.bboxLabel : "Not selected"}
              </span>
            </span>
            <span>
              Severity scale reserved exclusively for verified environmental
              measurements.
            </span>
          </div>
        </section>

        <section
          aria-label="Region and backend status"
          className="flex flex-col justify-between rounded-atlas border border-atlas-border bg-atlas-surface p-5"
        >
          <div className="space-y-4">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Pipeline Readiness
              </h2>
              <p className="mt-0.5 text-xs text-atlas-muted">
                Foundation shell status and connected backend state.
              </p>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-atlas-border pb-2">
                <dt className="text-atlas-muted">Backend API</dt>
                <dd className="tabular-mono text-atlas-text">
                  {health?.reachable
                    ? `ok (v${health.data?.version ?? "0.1.0"})`
                    : health?.error ?? "Checking..."}
                </dd>
              </div>
              <div className="flex items-center justify-between border-b border-atlas-border pb-2">
                <dt className="text-atlas-muted">Local Data Volume</dt>
                <dd className="tabular-mono text-atlas-text">
                  {health?.reachable
                    ? health.data?.data_dir_exists
                      ? "Present (0 scenes)"
                      : "Missing"
                    : "Unknown"}
                </dd>
              </div>
              <div className="flex items-center justify-between border-b border-atlas-border pb-2">
                <dt className="text-atlas-muted">Earthdata Credentials</dt>
                <dd className="tabular-mono text-atlas-text">
                  {health?.reachable
                    ? health.data?.credentials_configured.earthdata
                      ? "Configured"
                      : "Not configured"
                    : "Unknown"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-atlas-muted">Spectral Engine</dt>
                <dd className="tabular-mono text-atlas-text">
                  Scheduled Phase 04
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-4 rounded-lg border border-atlas-border bg-atlas-bg/60 p-3 text-xs text-atlas-muted">
            Click{" "}
            <Link
              href="/microscope"
              className="font-medium text-atlas-primary underline-offset-2 hover:underline"
            >
              Spectral Microscope
            </Link>{" "}
            or{" "}
            <Link
              href="/reports"
              className="font-medium text-atlas-primary underline-offset-2 hover:underline"
            >
              District Reports
            </Link>{" "}
            to verify route state continuity across the atlas.
          </div>
        </section>
      </div>

      {/* Observation timeline empty state */}
      <section
        aria-label="Observation timeline"
        className="rounded-atlas border border-atlas-border bg-atlas-surface p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-base font-semibold text-atlas-text">
            Observation Timeline
          </h2>
          <span className="tabular-mono text-xs text-atlas-muted">
            0 observations loaded
          </span>
        </div>
        <p className="mt-2 text-sm text-atlas-muted">
          No historical Sentinel-2 or EMIT acquisitions are indexed in Phase 00.
          Real observation dates and quality-filtered temporal traces will
          appear here after Phases 01–05.
        </p>
      </section>
    </div>
  );
}
