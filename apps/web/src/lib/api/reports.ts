import { API_BASE, apiFetch, parseApiError } from "./client";
import type { AOIInput, SensorType } from "./types";

export type ReportScopeType = "user_aoi" | "farm_polygon" | "verified_district";
export type ReportExportFormat = "pdf" | "csv" | "json";

export interface ReportRequest {
  scene_id: string;
  aoi?: AOIInput | null;
  scope_type: ReportScopeType;
  scope_name: string;
  boundary_source?: string | null;
  comparison_scene_id?: string | null;
  top_k_zones?: number;
  use_llm_wording?: boolean;
}

export interface AreaBreakdown {
  total_region_area_ha: number;
  observed_area_ha: number;
  valid_observation_area_ha: number;
  analyzed_agricultural_area_ha: number;
  excluded_or_unknown_area_ha: number;
  unobserved_outside_scene_area_ha: number;
  healthy_area_ha: number;
  mild_stress_area_ha: number;
  moderate_stress_area_ha: number;
  severe_stress_area_ha: number;
  total_potential_stress_area_ha: number;
  total_clipped_pixels: number;
  valid_observation_pixels: number;
  eligible_pixels: number;
  excluded_pixels: number;
  usable_coverage_pct_of_observed: number;
  eligible_coverage_pct_of_observed: number;
  potential_stress_pct_of_eligible: number;
  severe_stress_pct_of_eligible: number;
  pixel_area_ha: number;
  area_calculation_method: string;
  reconciliation_ok: boolean;
}

export interface PriorityInspectionZone {
  zone_id: string;
  rank: number;
  centroid_lon: number;
  centroid_lat: number;
  bbox_wgs84: [number, number, number, number];
  pixel_count: number;
  area_ha: number;
  mean_severity_0_100: number;
  max_severity_0_100: number;
  severity_category: string;
  mean_ndvi: number | null;
  mean_ndre: number | null;
  mean_ndmi: number | null;
  contributing_indicators: string[];
  recommended_action: string;
}

export interface DateToDateDelta {
  baseline_scene_id: string;
  baseline_acquired_at: string;
  target_scene_id: string;
  target_acquired_at: string;
  days_between: number;
  common_eligible_pixels: number;
  mean_delta_ndvi: number | null;
  mean_delta_ndre: number | null;
  mean_delta_ndmi: number | null;
  mean_delta_severity_0_100: number | null;
  note: string;
}

export interface ReportProvenance {
  scene_id: string;
  source_item_id: string;
  collection_id: string;
  sensor: SensorType;
  product: string;
  version: string;
  acquisition_mode: "live" | "local";
  acquired_at: string;
  ingested_at: string;
  last_updated_at: string;
  crs: string;
  analysis_resolution_m: number;
  native_resolutions_m: Record<string, number>;
  wavelength_range_nm: [number, number];
  band_count: number;
  pipeline_version: string;
  config_version: string;
  generator_mode: "deterministic_offline" | "llm_wording_assisted";
}

export interface DistrictReportResponse {
  report_id: string;
  generated_at: string;
  scope_type: ReportScopeType;
  scope_name: string;
  boundary_source: string | null;
  aoi_bbox_wgs84: [number, number, number, number];
  partial_scene_overlap: boolean;
  area_breakdown: AreaBreakdown;
  severity_counts: Record<string, number>;
  exclusion_reason_counts: Record<string, number>;
  naive_baseline_flagged_pixels: number;
  temporal_delta: DateToDateDelta | null;
  priority_zones: PriorityInspectionZone[];
  provenance: ReportProvenance;
  headline_summary: string;
  field_verification_guidance: string[];
  scientific_caveats: string[];
  timing_ms: number;
}

export function generateDistrictReport(
  payload: ReportRequest,
  signal?: AbortSignal,
): Promise<DistrictReportResponse> {
  return apiFetch<DistrictReportResponse>("/api/v1/reports/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function bboxesOverlap(
  a: readonly number[] | null | undefined,
  b: readonly number[] | null | undefined,
): boolean {
  if (!a || !b || a.length < 4 || b.length < 4) return false;
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

export function resolveReportAoi(
  region: { label: string; bbox: [number, number, number, number] } | null,
  scene: { bbox?: [number, number, number, number] | null; acquired_at?: string } | null,
): { aoi: AOIInput | null; scopeName: string; fellBackToScene: boolean } {
  if (!region) {
    return {
      aoi: null,
      scopeName: scene?.acquired_at
        ? `Satellite Image (${scene.acquired_at.slice(0, 10)})`
        : "Selected Satellite Image",
      fellBackToScene: false,
    };
  }
  if (scene?.bbox && !bboxesOverlap(region.bbox, scene.bbox)) {
    return {
      aoi: null,
      scopeName: scene.acquired_at
        ? `Satellite Image (${scene.acquired_at.slice(0, 10)})`
        : "Selected Satellite Image",
      fellBackToScene: true,
    };
  }
  return {
    aoi: { bbox: region.bbox },
    scopeName: region.label,
    fellBackToScene: false,
  };
}

export function isNoOverlapError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes("no_pixel_overlap") ||
    msg.includes("does not intersect") ||
    msg.includes("do not overlap")
  );
}

export function exportDistrictReport(
  payload: ReportRequest,
  format: ReportExportFormat,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  return (async () => {
    const response = await fetch(
      `${API_BASE}/api/v1/reports/export?format=${encodeURIComponent(format)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      },
    );

    if (!response.ok) {
      throw await parseApiError(response);
    }

    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(disposition);
    const filename = match?.[1] ?? `spectraearth-report.${format}`;
    const blob = await response.blob();
    return { blob, filename };
  })();
}
