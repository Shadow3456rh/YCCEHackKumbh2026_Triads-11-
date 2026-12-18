"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Satellite, Search, X } from "lucide-react";
import { formatSensorName } from "@/lib/formatters";
import { useAtlas } from "@/lib/state/atlas-context";

export function NoDataModal() {
  const router = useRouter();
  const { noDataNotice, dismissNoDataNotice, selectSatellite, scenes } =
    useAtlas();

  useEffect(() => {
    if (!noDataNotice) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissNoDataNotice();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [noDataNotice, dismissNoDataNotice]);

  if (!noDataNotice) return null;

  const hasS2 = scenes.some((s) => s.sensor === "sentinel2");
  const showS2Switch = noDataNotice.sensor !== "sentinel2" && hasS2;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nodata-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-atlas-spaceDeep/45 backdrop-blur-[2px] transition-opacity"
        onClick={dismissNoDataNotice}
      />
      <div className="atlas-enter relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-atlas-border bg-white p-6 shadow-2xl">
        <button
          type="button"
          onClick={dismissNoDataNotice}
          aria-label="Close popup"
          className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full border border-atlas-border bg-atlas-skyTint text-atlas-muted transition-colors hover:text-atlas-text"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-atlas-skySoft text-atlas-primary">
          <Satellite className="h-5 w-5" aria-hidden="true" />
        </div>

        <h2
          id="nodata-modal-title"
          className="font-heading text-lg font-semibold text-atlas-text"
        >
          {noDataNotice.title}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-atlas-muted">
          {noDataNotice.message}
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              dismissNoDataNotice();
              router.push("/explorer");
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-atlas-primary px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-atlas-primary/90"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Search {formatSensorName(noDataNotice.sensor)}</span>
          </button>

          {showS2Switch && (
            <button
              type="button"
              onClick={() => selectSatellite("sentinel2")}
              className="h-9 rounded-full border border-atlas-border bg-atlas-skyTint px-4 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/50 hover:text-atlas-primary"
            >
              Switch to Sentinel-2 L2A
            </button>
          )}

          <button
            type="button"
            onClick={dismissNoDataNotice}
            className="h-9 rounded-full px-3 text-xs font-medium text-atlas-muted transition-colors hover:text-atlas-text"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
