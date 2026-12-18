import type { SceneRecord, SensorType, TileLayerType } from "@/lib/api/types";

export const TILE_LAYERS: Array<{ id: TileLayerType; label: string }> = [
  { id: "stress", label: "Crop Health" },
  { id: "rgb", label: "Real Photo" },
  { id: "ndvi", label: "Crop Greenness" },
  { id: "quality", label: "Cloud & Soil" },
];

export const SEVERITY_COLORS: Record<string, string> = {
  healthy: "#2E7D32",
  mild: "#D6A600",
  mild_stress: "#D6A600",
  moderate: "#DD751E",
  moderate_stress: "#DD751E",
  severe: "#B83232",
  severe_stress: "#B83232",
  no_data: "#9BA8B7",
  excluded: "#9BA8B7",
  unknown: "#9BA8B7",
};

export function severityLabel(category: string | null): string {
  switch (category) {
    case "healthy":
      return "Healthy";
    case "mild":
    case "mild_stress":
      return "Mild Stress";
    case "moderate":
    case "moderate_stress":
      return "Moderate Stress";
    case "severe":
    case "severe_stress":
      return "High Stress";
    case "unknown":
    case null:
      return "Not Scored";
    default:
      return category.replaceAll("_", " ");
  }
}

export function formatSensorName(sensor: SensorType | string): string {
  if (sensor === "sentinel2") return "Sentinel-2";
  if (sensor === "emit") return "NASA EMIT";
  if (sensor === "landsat") return "Landsat 8/9";
  return sensor.toUpperCase();
}

export function formatSensorShort(sensor: SensorType | string): string {
  if (sensor === "sentinel2") return "S2 L2A";
  if (sensor === "emit") return "EMIT L2A";
  if (sensor === "landsat") return "L8/9 C2 L2";
  return sensor.toUpperCase();
}

export const SATELLITE_SELECTOR_OPTIONS = [
  { id: "all", label: "All Satellites", summary: "Compare Sentinel-2, NASA EMIT & Landsat 8/9" },
  { id: "sentinel2", label: "Sentinel-2", summary: "10–20 m sharp detail + early leaf stress" },
  { id: "emit", label: "NASA EMIT", summary: "285 light bands · 60 m deep diagnosis" },
  { id: "landsat", label: "Landsat 8/9", summary: "30 m + thermal band & cloud-gap fill" },
] as const;

export function formatRegionDisplay(
  region: { label: string; stateName: string } | null,
): string {
  if (!region) return "Select a region";
  const state = region.stateName.trim();
  if (!state || region.label.toLowerCase().includes(state.toLowerCase())) {
    return region.label;
  }
  return `${region.label}, ${state}`;
}

export function formatIndicatorPlain(indicator: string): string {
  const lower = indicator.toLowerCase();
  if (lower.includes("ndre") || lower.includes("chlorophyll") || lower.includes("red-edge")) {
    return "Low leaf health";
  }
  if (lower.includes("ndmi") || lower.includes("moisture") || lower.includes("water")) {
    return "Low crop moisture";
  }
  if (lower.includes("ndvi") || lower.includes("greenness")) {
    return "Low crop greenness";
  }
  if (lower.includes("sam")) {
    return "Unusual spectral match";
  }
  return indicator.replace(/\s*\([^)]*\)/g, "").trim();
}

export function formatProviderStatusPlain(status: string): string {
  switch (status.toLowerCase()) {
    case "ok":
      return "Ready";
    case "empty":
      return "No images found";
    case "credentials_missing":
      return "Login needed";
    case "unavailable":
    case "error":
      return "Unavailable";
    default:
      return status.replaceAll("_", " ");
  }
}

export function formatSceneShortId(sceneId: string): string {
  const idx = sceneId.indexOf(":");
  const raw = idx >= 0 ? sceneId.slice(idx + 1) : sceneId;
  return raw.length > 34 ? `${raw.slice(0, 32)}…` : raw;
}

export function sceneReadinessRank(scene: SceneRecord): number {
  if (scene.is_prepared) return 0;
  if (scene.status === "fetched_raw" || scene.status === "partial_coverage") {
    return 1;
  }
  return 2;
}

export function sortScenesForUi(scenes: SceneRecord[]): SceneRecord[] {
  return [...scenes].sort((a, b) => {
    const rankDiff = sceneReadinessRank(a) - sceneReadinessRank(b);
    if (rankDiff !== 0) return rankDiff;
    return b.acquired_at.localeCompare(a.acquired_at);
  });
}

export function sceneStatusTag(scene: SceneRecord): string {
  if (scene.is_prepared) return "Ready";
  if (scene.status === "fetched_raw" || scene.status === "partial_coverage") {
    return "Needs Prep";
  }
  return "Online Only";
}

export function formatSceneOptionLabel(scene: SceneRecord): string {
  const cloud =
    scene.cloud_cover_pct !== null
      ? ` · ${scene.cloud_cover_pct.toFixed(0)}% cloud`
      : "";
  return `${sceneStatusTag(scene)} · ${scene.acquired_at.slice(0, 10)} · ${formatSensorName(scene.sensor)}${cloud}`;
}

export function formatSceneAge(acquiredIso: string): string {
  const ms = Date.now() - Date.parse(acquiredIso);
  if (!Number.isFinite(ms)) return "Unknown";
  if (ms < 0) return "Scheduled";
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatMetric(
  value: number | null | undefined,
  decimals = 3,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return value.toFixed(decimals);
}
