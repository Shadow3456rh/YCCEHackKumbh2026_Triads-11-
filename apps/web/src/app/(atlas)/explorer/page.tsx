"use client";

import { EmptyStateCard } from "@/components/feedback/EmptyStateCard";
import { useAtlas } from "@/lib/state/atlas-context";

export default function DataExplorerPage() {
  const { mode, selectedRegion } = useAtlas();

  return (
    <div className="space-y-4">
      <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-5">
        <h2 className="font-heading text-base font-semibold text-atlas-text">
          Active Acquisition Context
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Selected Mode</dt>
            <dd className="mt-1 font-medium capitalize text-atlas-text">
              {mode} mode
            </dd>
          </div>
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Selected Region / AOI</dt>
            <dd className="mt-1 font-medium text-atlas-text">
              {selectedRegion ? selectedRegion.label : "Select a region"}
            </dd>
          </div>
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Supported Formats</dt>
            <dd className="tabular-mono mt-1 text-atlas-text">
              EMIT L2A .nc / Sentinel-2 L2A COG
            </dd>
          </div>
        </dl>
      </section>

      <EmptyStateCard
        title="Live Satellite Search & Local Dataset Import"
        description="Both Live Satellite catalog discovery (Planetary Computer STAC and NASA Earthdata EMIT) and Local Dataset import converge on the identical normalization and spectral analysis pipeline. No mock scenes or placeholder footprints are shown in Phase 00."
        phaseNote="Scheduled: Phase 01 (Live Ingestion) & Phase 02 (Local Dataset Import)"
        actionHref="/"
        actionLabel="Return to Overview"
      />
    </div>
  );
}
