"use client";

import { usePathname } from "next/navigation";
import { Menu, RefreshCw } from "lucide-react";
import { formatSensorShort } from "@/lib/formatters";
import {
  REGION_CONTEXT_OPTIONS,
  useAtlas,
} from "@/lib/state/atlas-context";
import { getNavItemByPathname } from "./nav-items";

export function Header() {
  const pathname = usePathname();
  const activeNav = getNavItemByPathname(pathname);
  const {
    regionId,
    setRegionId,
    customRegion,
    selectedScene,
    selectedDate,
    setMobileNavOpen,
    health,
    checkingHealth,
    refreshAll,
  } = useAtlas();

  const apiStatusLabel = checkingHealth
    ? "Checking API"
    : health?.reachable
      ? "API ready"
      : "API unavailable";

  const sensorLabel = selectedScene
    ? formatSensorShort(selectedScene.sensor)
    : null;

  return (
    <header className="sticky top-0 z-30 border-b border-atlas-border/70 bg-atlas-surface/85 backdrop-blur-xl">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-atlas-border bg-atlas-skyTint text-atlas-text hover:bg-atlas-skySoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary lg:hidden"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="min-w-0">
            <h1 className="truncate font-heading text-lg font-semibold leading-tight text-atlas-text sm:text-xl">
              {activeNav.label}
            </h1>
            <p className="hidden truncate text-xs text-atlas-muted sm:block">
              {activeNav.subtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <label htmlFor="atlas-region-select" className="sr-only">
              Region or area of interest
            </label>
            <select
              id="atlas-region-select"
              value={regionId}
              onChange={(e) => setRegionId(e.target.value)}
              className="h-9 max-w-[225px] rounded-full border border-atlas-border bg-atlas-skyTint px-3.5 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
            >
              <option value="">Select a region</option>
              {REGION_CONTEXT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
              {customRegion && (
                <option value={customRegion.id}>{customRegion.label}</option>
              )}
            </select>
          </div>

          <div
            className="hidden items-center gap-1.5 rounded-full border border-atlas-border bg-atlas-skyTint px-3.5 py-1.5 text-xs md:inline-flex"
            aria-label="Selected observation context"
          >
            {sensorLabel && (
              <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[11px] font-semibold text-atlas-primary">
                {sensorLabel}
              </span>
            )}
            <span className="text-atlas-muted">Date:</span>
            <span className="tabular-mono text-atlas-text">
              {selectedDate ?? "No image selected"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={checkingHealth}
            aria-label="Refresh backend status and scene catalog"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-atlas-border bg-atlas-skyTint px-3.5 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/50 hover:bg-atlas-skySoft hover:text-atlas-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-atlas-primary ${
                checkingHealth ? "animate-spin" : ""
              }`}
              aria-hidden="true"
            />
            <span>{apiStatusLabel}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
