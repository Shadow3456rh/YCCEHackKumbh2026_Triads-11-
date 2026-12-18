"use client";

import type { ReactNode } from "react";
import { AlertCircle, Info, Loader2 } from "lucide-react";
import { useEstimatedProgress } from "@/lib/performance/use-estimated-progress";

interface StatusBannerProps {
  tone?: "neutral" | "accent";
  title: string;
  detail?: string | null;
  loading?: boolean;
  estimatedSeconds?: number;
  progress?: number | null;
  action?: ReactNode;
}

/**
 * Operational status banner using strictly neutral slate or primary blue tones.
 * Never uses green/yellow/orange/red severity colors for operational messaging.
 */
export function StatusBanner({
  tone = "neutral",
  title,
  detail,
  loading = false,
  estimatedSeconds = 5,
  progress = null,
  action,
}: StatusBannerProps) {
  const estimate = useEstimatedProgress({
    active: loading,
    estimatedSeconds,
    progress,
  });

  const borderClass =
    tone === "accent"
      ? "border-atlas-primary/30 bg-atlas-primary/5"
      : "border-atlas-border bg-atlas-bg/80";

  return (
    <div
      role="status"
      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs ${borderClass}`}
    >
      {loading ? (
        <Loader2
          className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-atlas-primary"
          aria-hidden="true"
        />
      ) : tone === "accent" ? (
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-atlas-primary"
          aria-hidden="true"
        />
      ) : (
        <AlertCircle
          className="mt-0.5 h-4 w-4 shrink-0 text-atlas-muted"
          aria-hidden="true"
        />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-atlas-text">{title}</p>
          {loading && estimate.formatted && (
            <span className="tabular-mono rounded border border-atlas-border bg-atlas-surface px-1.5 py-0.5 text-[10px] text-atlas-primary">
              {estimate.formatted}
            </span>
          )}
        </div>
        {detail && <p className="break-words text-atlas-muted">{detail}</p>}
        {loading && (
          <div className="pt-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-atlas-border/60">
              <div
                className="h-full rounded-full bg-atlas-primary transition-all duration-300 ease-out"
                style={{
                  width: `${Math.max(
                    6,
                    Math.min(
                      96,
                      Math.round(
                        (progress !== null && Number.isFinite(progress)
                          ? progress
                          : Math.min(0.92, estimate.elapsedSec / Math.max(1, estimatedSeconds))) * 100,
                      ),
                    ),
                  )}%`,
                }}
              />
            </div>
          </div>
        )}
        {action && <div className="flex flex-wrap gap-2 pt-1">{action}</div>}
      </div>
    </div>
  );
}
