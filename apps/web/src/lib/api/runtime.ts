import { API_BASE, apiFetch } from "./client";
import type {
  AnalysisSummaryRequest,
  AnalysisSummaryResponse,
  AOIInput,
  CompareMlResponse,
  PixelResponse,
  SceneIntelligenceRequest,
  SceneIntelligenceResponse,
  SceneTileMetadataResponse,
  SuperpixelStatsResponse,
  TileLayerType,
} from "./types";

export interface QueryPixelParams {
  scene_id: string;
  lon: number;
  lat: number;
  include_history?: boolean;
}

export function queryPixel(
  params: QueryPixelParams,
  signal?: AbortSignal,
): Promise<PixelResponse> {
  const qs = new URLSearchParams({
    scene_id: params.scene_id,
    lon: params.lon.toString(),
    lat: params.lat.toString(),
    include_history: String(params.include_history ?? true),
  });
  return apiFetch<PixelResponse>(`/api/v1/pixel?${qs.toString()}`, {
    signal,
  });
}

export function getTileMetadata(
  sceneId: string,
  signal?: AbortSignal,
): Promise<SceneTileMetadataResponse> {
  return apiFetch<SceneTileMetadataResponse>(
    `/api/v1/tiles/${encodeURIComponent(sceneId)}/metadata`,
    { signal },
  );
}

export function buildTileUrlTemplate(
  sceneId: string,
  layer: TileLayerType,
): string {
  return `${API_BASE}/api/v1/tiles/${encodeURIComponent(sceneId)}/${layer}/{z}/{x}/{y}.png`;
}

export function resolveBackendTileUrl(tileUrlTemplate: string): string {
  if (
    tileUrlTemplate.startsWith("http://") ||
    tileUrlTemplate.startsWith("https://") ||
    tileUrlTemplate.startsWith(API_BASE)
  ) {
    return tileUrlTemplate;
  }
  return `${API_BASE}${tileUrlTemplate.startsWith("/") ? "" : "/"}${tileUrlTemplate}`;
}

export function postAnalysisSummary(
  payload: AnalysisSummaryRequest,
  signal?: AbortSignal,
): Promise<AnalysisSummaryResponse> {
  return apiFetch<AnalysisSummaryResponse>("/api/v1/analysis/summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function getSuperpixelStats(
  sceneId: string,
  signal?: AbortSignal,
): Promise<SuperpixelStatsResponse> {
  return apiFetch<SuperpixelStatsResponse>(
    `/api/v1/tiles/${encodeURIComponent(sceneId)}/superpixels/stats`,
    { signal },
  );
}

export function postAnalysisIntelligence(
  payload: SceneIntelligenceRequest,
  signal?: AbortSignal,
): Promise<SceneIntelligenceResponse> {
  return apiFetch<SceneIntelligenceResponse>("/api/v1/analysis/intelligence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function postCompareMl(
  payload: {
    scene_ids: string[];
    aoi?: AOIInput | null;
    different_regions?: boolean;
  },
  signal?: AbortSignal,
): Promise<CompareMlResponse> {
  return apiFetch<CompareMlResponse>("/api/v1/analysis/compare-ml", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}
