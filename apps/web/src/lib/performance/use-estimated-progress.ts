"use client";

import { useEffect, useState } from "react";

export interface EstimatedProgressOptions {
  active: boolean;
  estimatedSeconds?: number;
  progress?: number | null;
}

export interface EstimatedProgressState {
  elapsedSec: number;
  etaSec: number | null;
  formatted: string;
}

export function formatDurationEstimate(
  elapsedSec: number,
  etaSec: number | null,
  progress?: number | null,
): string {
  const elapsedLabel =
    elapsedSec < 10
      ? `${elapsedSec.toFixed(1)}s`
      : `${Math.round(elapsedSec)}s`;

  const pct =
    typeof progress === "number" && Number.isFinite(progress) && progress > 0 && progress < 1
      ? `${Math.round(progress * 100)}% · `
      : "";

  if (etaSec === null) {
    return `${pct}Elapsed ${elapsedLabel}`;
  }
  if (etaSec <= 0.4) {
    return `${pct}Elapsed ${elapsedLabel} · Finalizing…`;
  }
  const etaLabel = etaSec < 10 ? `~${etaSec.toFixed(1)}s` : `~${Math.round(etaSec)}s`;
  return `${pct}Elapsed ${elapsedLabel} · Est. ${etaLabel} left`;
}

export function useEstimatedProgress({
  active,
  estimatedSeconds = 5,
  progress = null,
}: EstimatedProgressOptions): EstimatedProgressState {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!active) {
      setElapsedSec(0);
      return;
    }

    const startedAt = performance.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((performance.now() - startedAt) / 1000);
    }, 100);

    return () => window.clearInterval(id);
  }, [active]);

  if (!active) {
    return { elapsedSec: 0, etaSec: null, formatted: "" };
  }

  let etaSec: number;
  if (
    typeof progress === "number" &&
    Number.isFinite(progress) &&
    progress > 0.05 &&
    progress < 0.99 &&
    elapsedSec > 0.4
  ) {
    etaSec = Math.min(300, Math.max(0.5, (elapsedSec * (1 - progress)) / progress));
  } else {
    etaSec = Math.max(0, estimatedSeconds - elapsedSec);
  }

  return {
    elapsedSec,
    etaSec,
    formatted: formatDurationEstimate(elapsedSec, etaSec, progress),
  };
}
