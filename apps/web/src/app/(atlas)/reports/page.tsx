"use client";

import { EmptyStateCard } from "@/components/feedback/EmptyStateCard";
import { useAtlas } from "@/lib/state/atlas-context";

export default function DistrictReportsPage() {
  const { selectedRegion, mode } = useAtlas();

  return (
    <div className="space-y-4">
      <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-5">
        <h2 className="font-heading text-base font-semibold text-atlas-text">
          Reporting Scope
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Selected AOI</dt>
            <dd className="mt-1 font-medium text-atlas-text">
              {selectedRegion ? selectedRegion.label : "Select a region"}
            </dd>
          </div>
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Data Mode</dt>
            <dd className="mt-1 font-medium capitalize text-atlas-text">
              {mode}
            </dd>
          </div>
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Report Generator</dt>
            <dd className="tabular-mono mt-1 text-atlas-text">
              Deterministic offline CSV/PDF
            </dd>
          </div>
        </dl>
      </section>

      <EmptyStateCard
        title="District & Farm Agricultural Health Briefs"
        description="Zonal area denominators (valid, excluded, unknown), priority inspection zones, and deterministic CSV/PDF export from verified backend computations will populate here. No fabricated recommendations or invented area totals are shown in Phase 00."
        phaseNote="Scheduled: Phase 08 (District Reports)"
        actionHref="/"
        actionLabel="Return to Overview"
      />
    </div>
  );
}
