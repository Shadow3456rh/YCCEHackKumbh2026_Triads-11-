import { apiFetch } from "./client";

export type WeatherSignalKey =
  | "heat_and_dry"
  | "drought_watch"
  | "heat_watch"
  | "excess_rain"
  | "adequate_moisture"
  | "normal"
  | "unavailable";

export interface DailyWeatherPoint {
  date: string;
  temp_max_c: number | null;
  temp_min_c: number | null;
  temp_mean_c: number | null;
  precipitation_mm: number | null;
  cumulative_precipitation_mm: number | null;
  humidity_mean_pct: number | null;
  et0_mm: number | null;
  vpd_max_kpa: number | null;
  is_satellite_pass: boolean;
}

export interface WeatherSummary {
  rainfall_7d_mm: number | null;
  rainfall_14d_mm: number | null;
  rainfall_30d_mm: number | null;
  et0_14d_mm: number | null;
  water_balance_14d_mm: number | null;
  temp_mean_7d_c: number | null;
  temp_max_7d_c: number | null;
  temp_min_7d_c: number | null;
  temp_max_30d_c: number | null;
  mean_humidity_7d_pct: number | null;
  max_vpd_7d_kpa: number | null;
  dry_days_14d: number | null;
  consecutive_dry_days: number | null;
  heat_stress_days_30d: number | null;
  stress_context_signal: WeatherSignalKey;
  stress_context_label: string;
  context_summary: string;
  observed_days: number;
  window_days: number;
}

export interface WeatherOutlookDay {
  date: string;
  temp_max_c: number | null;
  temp_min_c: number | null;
  precipitation_mm: number | null;
  rain_chance_pct: number | null;
}

export interface WeatherContextResponse {
  available: boolean;
  source: string;
  source_endpoint: string | null;
  source_label: string;
  cached: boolean;
  lat: number;
  lon: number;
  grid_lat: number | null;
  grid_lon: number | null;
  target_date: string;
  window_start: string;
  window_end: string;
  scene_id: string | null;
  selected_day?: DailyWeatherPoint | null;
  outlook?: WeatherOutlookDay[];
  outlook_summary?: string | null;
  summary: WeatherSummary;
  daily: DailyWeatherPoint[];
  disclaimer: string;
  error_message: string | null;
  timing_ms: number;
}

export function fetchWeatherContext(
  params: {
    lat: number;
    lon: number;
    date?: string | null;
    days?: number;
    sceneId?: string | null;
  },
  signal?: AbortSignal,
): Promise<WeatherContextResponse> {
  const qs = new URLSearchParams({
    lat: params.lat.toFixed(4),
    lon: params.lon.toFixed(4),
    days: String(params.days ?? 30),
  });
  if (params.date) {
    qs.set("date", params.date.slice(0, 10));
  }
  if (params.sceneId) {
    qs.set("scene_id", params.sceneId);
  }
  return apiFetch<WeatherContextResponse>(`/api/v1/weather?${qs.toString()}`, {
    signal,
  });
}
