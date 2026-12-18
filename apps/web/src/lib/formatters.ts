import type { SceneRecord, TileLayerType } from "@/lib/api/types";

export const TILE_LAYERS: Array<{ id: TileLayerType; label: string }> = [
  { id: "rgb", label: "True RGB" },
  { id: "stress", label: "Stress" },
  { id: "quality", label: "Quality Mask" },
  { id: "ndvi", label: "NDVI" },
];

export const SEVERITY_COLORS: Record<string, string> = {
  healthy: "#2E7D32",
  mild_stress: "#D6A600",
  moderate_stress: "#DD751E",
  severe_stress: "#B83232",
  no_data: "#9BA8B7",
  excluded: "#9BA8B7",
};

export function severityLabel(category: string | null): string {
  switch (category) {
    case "healthy":
      return "Healthy";
    case "mild_stress":
      return "Mild Stress";
    case "moderate_stress":
      return "Moderate Stress";
    case "severe_stress":
      return "Severe Stress";
    case "unknown":
    case null:
      return "Unknown / Excluded";
    default:
      return category.replaceAll("_", " ");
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
    return "Raw - Prepare";
  }
  return "Catalog Only";
}

export function formatSceneOptionLabel(scene: SceneRecord): string {
  return `[${sceneStatusTag(scene)}] ${scene.acquired_at.slice(0, 10)} · ${scene.sensor.toUpperCase()} · ${formatSceneShortId(scene.scene_id)}`;
}

export function formatSceneAge(acquiredIso: string): string {
  const ms = Date.now() - Date.parse(acquiredIso);
  if (!Number.isFinite(ms)) return "Unknown";
  if (ms < 0) return "Scheduled UTC";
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
