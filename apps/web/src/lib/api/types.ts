/**
 * TypeScript domain contracts matching FastAPI Pydantic schemas.
 */

export type SensorType = "sentinel2" | "emit" | "landsat";
export type SearchSensorFilter = "sentinel2" | "emit" | "landsat" | "all";
export type AcquisitionMode = "live" | "local";
export type TileLayerType = "rgb" | "stress" | "quality" | "ndvi" | "cloud_mask";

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

export interface SuperpixelStatsResponse {
  scene_id: string;
  algorithm: string;
  step_px: number;
  compactness: number;
  superpixel_count: number;
  eligible_pixels: number;
  mean_pixels_per_superpixel: number;
  reduction_ratio: number;
  timing_ms: number;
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

export type RiskLevel = "low" | "watch" | "elevated" | "critical";

export interface SceneIntelligenceRequest {
  scene_id: string;
  aoi?: AOIInput | null;
  max_clusters?: number;
  seed?: number;
}

export interface CloudMaskSummary {
  total_pixels: number;
  clear_sky_pixels: number;
  eligible_crop_pixels: number;
  cloud_pixels: number;
  shadow_pixels: number;
  water_snow_pixels: number;
  soil_roof_pixels: number;
  nodata_or_invalid_pixels: number;
  clear_sky_pct: number;
  cloud_masked_pct: number;
  shadow_masked_pct: number;
  other_excluded_pct: number;
  mask_layer_used: string;
  summary_label: string;
}

export interface MLFeatureWeight {
  feature_id: string;
  label: string;
  importance_pct: number;
  healthy_core_mean: number | null;
  stressed_mean: number | null;
}

export interface MLModelMetadata {
  model_name: string;
  model_version: string;
  algorithm: string;
  training_mode: "scene_adaptive_unsupervised_provisional";
  validation_status: "unvalidated_no_ground_truth_labels";
  seed: number;
  reference_core_pixels: number;
  evaluated_pixels: number;
  cluster_count: number;
  silhouette_score: number | null;
  feature_names: string[];
  has_red_edge: boolean;
}

export interface FieldClusterZone {
  zone_id: string;
  rank: number;
  cluster_label: string;
  risk_level: RiskLevel;
  centroid_lon: number;
  centroid_lat: number;
  bbox_wgs84: [number, number, number, number];
  pixel_count: number;
  area_ha: number;
  mean_health_score_0_100: number;
  mean_stress_0_100: number;
  ml_risk_score_0_100: number;
  anomaly_score_0_100: number;
  mean_ndvi: number | null;
  mean_ndre: number | null;
  mean_ndmi: number | null;
  mean_sam_angle: number | null;
  dominant_driver: string;
  recommended_action: string;
}

export interface SceneIntelligenceResponse {
  scene_id: string;
  sensor: SensorType;
  acquired_at: string;
  analysis_resolution_m: number;
  cloud_mask: CloudMaskSummary;
  ml_model: MLModelMetadata;
  predicted_risk_counts: Record<string, number>;
  predicted_risk_area_ha: Record<string, number>;
  at_risk_area_ha: number;
  anomaly_area_ha: number;
  healthy_core_area_ha: number;
  mean_ml_risk_0_100: number | null;
  feature_weights: MLFeatureWeight[];
  clusters: FieldClusterZone[];
  headline: string;
  uncertainty_note: string;
  timing_ms: number;
}

export interface CompareMlSubScores {
  wasserstein_emd_0_100: number;
  jensen_shannon_0_100: number;
  ks_shift_0_100: number;
  feature_mahalanobis_0_100: number;
}

export interface CompareMlFeatureDelta {
  feature: string;
  label: string;
  first_median: number | null;
  last_median: number | null;
  delta: number | null;
  robust_z_shift: number | null;
}

export interface CompareMlPassStats {
  scene_id: string;
  acquired_at: string;
  sensor: SensorType;
  eligible_pixels: number;
  clear_sky_pct: number;
  mean_severity_0_100: number | null;
  median_severity_0_100: number | null;
  health_score_0_100?: number | null;
  high_stress_pct?: number;
  ndvi_median?: number | null;
  ndre_median?: number | null;
  ndmi_median?: number | null;
  sam_median?: number | null;
}

export interface CompareMlTransitionMetrics {
  matched_pixels: number;
  improved_pct: number;
  stable_pct: number;
  worsened_pct: number;
  newly_severe_pct: number;
  mean_pixel_delta: number;
  rmse_severity_0_100: number;
}

export interface CompareMlResponse {
  algorithm: string;
  model_version: string;
  validation_status: "unvalidated_no_ground_truth_labels";
  different_regions: boolean;
  passes_compared: number;
  first_date: string;
  last_date: string;
  similarity_score_0_100: number;
  change_score_0_100: number;
  confidence_score_0_100: number;
  cosine_similarity_0_100?: number;
  first_health_score_0_100?: number | null;
  last_health_score_0_100?: number | null;
  health_score_delta?: number | null;
  direction: "improving" | "stable" | "deteriorating" | "distinct_regions";
  verdict_label: string;
  dominant_driver: string;
  field_priority?: "low" | "watch" | "high";
  field_priority_label?: string;
  action_takeaway?: string;
  explanation: string;
  sub_scores: CompareMlSubScores;
  feature_deltas: CompareMlFeatureDelta[];
  pass_stats: CompareMlPassStats[];
  transition?: CompareMlTransitionMetrics | null;
  pairwise_similarity: number[][];
  timing_ms: number;
}
