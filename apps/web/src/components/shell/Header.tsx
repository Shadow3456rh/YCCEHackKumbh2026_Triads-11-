"use client";

import { usePathname } from "next/navigation";
import { Menu, RefreshCw, Satellite } from "lucide-react";
import { formatSensorName, formatSensorShort } from "@/lib/formatters";
import { useAtlas } from "@/lib/state/atlas-context";
import { getNavItemByPathname } from "./nav-items";

export function Header() {
  const pathname = usePathname();
  const activeNav = getNavItemByPathname(pathname);
  const {
    selectedSensor,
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

  const sensorLabel = formatSensorShort(selectedSensor);

  return (
    <header className="sticky top-0 z-30 border-b border-atlas-border/70 bg-atlas-surface/85 backdrop-blur-xl print:hidden">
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
          <div
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-atlas-border bg-atlas-skyTint px-3.5 text-xs"
            aria-label="Active satellite source"
            title="Change satellite in the left Satellite Sources sidebar"
          >
            <Satellite
              className="h-3.5 w-3.5 text-atlas-primary"
              aria-hidden="true"
            />
            <span className="font-semibold text-atlas-text">
              {formatSensorName(selectedSensor)}
            </span>
            <span className="tabular-mono hidden rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-semibold text-atlas-primary sm:inline">
              {sensorLabel}
            </span>
          </div>

          <div
            className="hidden items-center gap-1.5 rounded-full border border-atlas-border bg-atlas-skyTint px-3.5 py-1.5 text-xs md:inline-flex"
            aria-label="Selected observation context"
          >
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
