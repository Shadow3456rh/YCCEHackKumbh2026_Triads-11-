"use client";

import { EmptyStateCard } from "@/components/feedback/EmptyStateCard";
import { useAtlas } from "@/lib/state/atlas-context";

export default function SpectralMicroscopePage() {
  const { selectedRegion, selectedSceneId, selectedDate } = useAtlas();

  return (
    <div className="space-y-4">
      <section className="rounded-atlas border border-atlas-border bg-atlas-surface p-5">
        <h2 className="font-heading text-base font-semibold text-atlas-text">
          Pixel Inspection Context
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Region / AOI</dt>
            <dd className="mt-1 font-medium text-atlas-text">
              {selectedRegion ? selectedRegion.label : "Select a region"}
            </dd>
          </div>
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Active Scene</dt>
            <dd className="tabular-mono mt-1 text-atlas-text">
              {selectedSceneId ?? "No scene selected"}
            </dd>
          </div>
          <div className="rounded-lg border border-atlas-border bg-atlas-bg/60 p-3">
            <dt className="text-atlas-muted">Observation Date</dt>
            <dd className="tabular-mono mt-1 text-atlas-text">
              {selectedDate ?? "—"}
            </dd>
          </div>
        </dl>
      </section>

      <EmptyStateCard
        title="Measured Reflectance & Quality Inspector"
        description="Clicking any covered pixel on a prepared scene will display raw measured reflectance across actual sensor wavelengths (dense NASA EMIT ~380–2500 nm or discrete Sentinel-2 bands), quality mask reasons, spectral indices (NDVI, NDRE, NDMI, SAM), and multi-date history in under 500 ms."
        phaseNote="Scheduled: Phase 06 (Pixel API & Tiles) & Phase 07 (Atlas UI)"
        actionHref="/explorer"
        actionLabel="Go to Data Explorer"
      />
    </div>
  );
}
