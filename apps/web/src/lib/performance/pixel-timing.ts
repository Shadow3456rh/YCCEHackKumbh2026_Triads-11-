/**
 * Browser-side performance instrumentation for Spectral Microscope clicks.
 * Distinguishes HTTP response timing from full DOM/SVG chart paint completion.
 */

export interface PixelTimingRecord {
  requestId: number;
  sceneId: string;
  lon: number;
  lat: number;
  clickTs: number;
  responseTs: number;
  paintTs: number;
  apiFetchMs: number;
  serverTimingMs: number;
  renderMs: number;
  totalClickToCurveMs: number;
  analysisStatus: string;
  cold: boolean;
}

export interface PercentileStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

const MAX_RECORDS = 120;
const records: PixelTimingRecord[] = [];
const seenScenes = new Set<string>();

declare global {
  interface Window {
    __SPECTRAEARTH_PERF__?: {
      records: PixelTimingRecord[];
      getStats: () => PercentileStats;
      clear: () => void;
    };
  }
}

function syncWindowHook(): void {
  if (typeof window === "undefined") return;
  window.__SPECTRAEARTH_PERF__ = {
    records: [...records],
    getStats: () => computeTimingStats(records),
    clear: () => {
      records.length = 0;
      seenScenes.clear();
      syncWindowHook();
    },
  };
}

export function isSceneCold(sceneId: string): boolean {
  return !seenScenes.has(sceneId);
}

export function recordPixelTiming(
  entry: Omit<PixelTimingRecord, "cold">,
): PixelTimingRecord {
  const cold = !seenScenes.has(entry.sceneId);
  seenScenes.add(entry.sceneId);

  const fullRecord: PixelTimingRecord = { ...entry, cold };
  records.push(fullRecord);
  if (records.length > MAX_RECORDS) {
    records.shift();
  }
  syncWindowHook();
  return fullRecord;
}

export function getPixelTimingRecords(): PixelTimingRecord[] {
  return [...records];
}

export function computePercentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const rank = (pct / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  const weight = rank - low;
  return sorted[low] * (1 - weight) + sorted[high] * weight;
}

export function computeTimingStats(
  items: PixelTimingRecord[] = records,
): PercentileStats {
  if (items.length === 0) {
    return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const totals = items
    .map((item) => item.totalClickToCurveMs)
    .sort((a, b) => a - b);
  return {
    count: totals.length,
    p50Ms: Number(computePercentile(totals, 50).toFixed(2)),
    p95Ms: Number(computePercentile(totals, 95).toFixed(2)),
    p99Ms: Number(computePercentile(totals, 99).toFixed(2)),
    maxMs: Number(totals[totals.length - 1].toFixed(2)),
  };
}
