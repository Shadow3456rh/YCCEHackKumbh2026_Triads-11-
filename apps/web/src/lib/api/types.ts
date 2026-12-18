/**
 * TypeScript domain contracts matching FastAPI Pydantic schemas.
 */

export type SensorType = "sentinel2" | "emit" | "landsat";
export type SearchSensorFilter = "sentinel2" | "emit" | "landsat" | "all";
export type AcquisitionMode = "live" | "local";
export type TileLayerType = "rgb" | "stress" | "quality" | "ndvi";

export type SceneAvailabilityStatus =
  | "discovered"
  | "fetched_raw"
  | "partial_coverage"
  | "unavailable"
  | "error";

export interface AOIInput {
  bbox?: [number, number, number, number] | null;
  geometry?: Record<string, unknown> | null;
}

export interface AssetReference {
  band_id: string;
  asset_key: string;
  href_sanitized: string;
  media_type: string | null;
  native_resolution_m: number | null;
  local_path: string | null;
  present: boolean;
  sha256: string | null;
  size_bytes: number | null;
  nodata: number | null;
  width: number | null;
  height: number | null;
  crs: string | null;
}

export interface SceneRecord {
  scene_id: string;
  sensor: SensorType;
  product: string;
  version: string;
  source_item_id: string;
  collection_id: string;
  acquisition_mode: AcquisitionMode;
  acquired_at: string;
  ingested_at: string;
  footprint_geojson: Record<string, unknown>;
  bbox: [number, number, number, number];
  crs: string | null;
  cloud_cover_pct: number | null;
  aoi_coverage_pct: number | null;
  fully_covers_aoi: boolean | null;
  native_resolutions: Record<string, number>;
  bands: string[];
  assets: AssetReference[];
  local_artifact_ids: string[];
  manifest_path: string | null;
  status: SceneAvailabilityStatus;
  quality_warnings: string[];
  is_derived_crop: boolean;
  provenance_source: string | null;
  scale_offset: Record<string, Record<string, number>>;
  is_prepared?: boolean;
  pipeline_version: string;
}

export interface SceneSearchRequest {
  sensor: SearchSensorFilter;
  aoi: AOIInput;
  start_date: string;
  end_date: string;
  max_cloud_cover?: number | null;
  limit?: number;
  page_token?: string | null;
}

export interface ProviderSearchStatus {
  sensor: SensorType;
  collection_id: string;
  status:
    | "ok"
    | "empty"
    | "credentials_missing"
    | "provider_unavailable"
    | "error";
  error_code: string | null;
  message: string;
  checked_at: string;
}

export interface SceneSearchResponse {
  items: SceneRecord[];
  total_returned: number;
  next_page_token: string | null;
  provider_statuses: ProviderSearchStatus[];
  checked_at: string;
}

export interface SceneListResponse {
  items: SceneRecord[];
  total: number;
}

export interface FetchRequest {
  sensor: SensorType;
  source_item_id: string;
  aoi: AOIInput;
  collection_id?: string | null;
  bands?: string[] | null;
}

export interface RefreshRequest {
  sensor: SearchSensorFilter;
  aoi: AOIInput;
  start_date: string;
  end_date: string;
  max_cloud_cover?: number | null;
  limit?: number;
  run_async?: boolean;
}

export type JobState = "queued" | "running" | "ready" | "error" | "no-new-data";

export interface JobStatus {
  job_id: string;
  job_type: "fetch" | "refresh";
  state: JobState;
  progress_if_known: number | null;
  message: string;
  scene_id: string | null;
  discovered_count: number;
  new_scenes_count: number;
  created_at: string;
  updated_at: string;
  retryable: boolean;
  error_code: string | null;
  manifest_path: string | null;
}

export interface LocalImportRequest {
  input_path: string;
  sensor?: SensorType | null;
  aoi?: AOIInput | null;
}

export interface LocalImportResponse {
  scene: SceneRecord;
  created: boolean;
  validation_warnings: string[];
}

export interface NormalizedCubeMetadata {
  scene_id: string;
  sensor: SensorType;
  product: string;
  version: string;
  acquired_at: string;
  normalized_at: string;
  pipeline_version: string;
  crs: string;
  transform: [number, number, float: number, number, number, number];
  width: number;
  height: number;
  band_count: number;
  analysis_resolution_m: number;
  native_resolutions_m: Record<string, number>;
  bands: string[];
  wavelengths_nm: number[];
  good_wavelengths: boolean[];
  nodata_value: string;
  bbox_wgs84: [number, number, number, number];
  partial_coverage: boolean;
  quality_layer: "SCL" | "EMIT_GLT_MASK";
  quality_warnings: string[];
}

export interface PixelSample {
  band_id: string;
  wavelength_nm: number;
  reflectance: number | null;
  quality_flags: string[];
}

export interface PixelIndices {
  ndvi: number | null;
  ndre: number | null;
  ndmi: number | null;
  ci_red_edge: number | null;
  bsi: number | null;
  sam_angle: number | null;
  red_edge_slope: number | null;
}

export interface PixelSeverity {
  score: number | null;
  scale: "0-100";
  category: string | null;
  contributing_factors: string[];
  uncertainty_note: string;
}

export interface PixelReferenceSpectrum {
  source: string;
  wavelengths_nm: number[];
  reflectance: number[];
}

export interface TemporalPixelObservation {
  scene_id: string;
  acquired_at: string;
  valid_observation: boolean;
  ndvi: number | null;
  ndre: number | null;
  ndmi: number | null;
  sam_angle: number | null;
  severity_0_100: number | null;
  rejection_reasons: string[];
}

export interface PixelResponse {
  scene_id: string;
  sensor: SensorType;
  acquired_at: string;
  ingested_at: string;
  lon: number;
  lat: number;
  row: number | null;
  col: number | null;
  crs: string;
  native_resolution: Record<string, number>;
  analysis_resolution: number;
  covered: boolean;
  analysis_status: "ok" | "excluded" | "unknown" | "outside_coverage";
  rejection_reasons: string[];
  quality_class: number | null;
  quality_label: string | null;
  samples: PixelSample[];
  indices: PixelIndices;
  severity: PixelSeverity;
  reference: PixelReferenceSpectrum | null;
  temporal_observations: TemporalPixelObservation[];
  config_version: string;
  timing_ms: number;
}

export interface LegendEntry {
  label: string;
  color_hex: string;
  description: string;
}

export interface TileLayerInfo {
  layer: TileLayerType;
  label: string;
  tile_url_template: string;
  legend: LegendEntry[];
}

export interface SceneTileMetadataResponse {
  scene_id: string;
  sensor: SensorType;
  acquired_at: string;
  crs: string;
  bbox_wgs84: [number, number, number, number];
  min_zoom: intLike;
  max_zoom: intLike;
  tile_size: number;
  pipeline_version: string;
  config_version: string;
  layers: TileLayerInfo[];
}

type intLike = number;

export interface AnalysisSummaryRequest {
  scene_id: string;
  aoi?: AOIInput | null;
}

export interface AnalysisSummaryResponse {
  scene_id: string;
  sensor: SensorType;
  acquired_at: string;
  analysis_resolution_m: number;
  total_pixels: number;
  valid_observation_pixels: number;
  eligible_pixels: number;
  excluded_pixels: number;
  analyzed_area_ha: number;
  potential_stress_area_ha: number;
  severe_stress_area_ha: number;
  usable_coverage_pct: number;
  eligible_coverage_pct: number;
  severity_counts: Record<string, number>;
  exclusion_reason_counts: Record<string, intLike>;
  naive_baseline_flagged_pixels: number;
  config_version: string;
  timing_ms: number;
}
