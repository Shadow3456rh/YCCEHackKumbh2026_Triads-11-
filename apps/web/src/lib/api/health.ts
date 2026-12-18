export interface SourceStatus {
  id: "sentinel-2-l2a" | "nasa-emit-l2a" | "landsat-c2-l2";
  label: string;
  collection: string;
  status: "phase_01_pending" | "not_configured" | "available" | "unavailable";
  detail: string;
  last_checked_at: string | null;
}

export interface HealthResponse {
  status: "ok";
  service: string;
  version: string;
  pipeline_version: string;
  timestamp: string;
  uptime_seconds: number;
  data_dir_exists: boolean;
  credentials_configured: {
    earthdata: boolean;
    planetary_computer_key: boolean;
  };
  sources: SourceStatus[];
}

export interface HealthCheckResult {
  reachable: boolean;
  data: HealthResponse | null;
  error: string | null;
  checkedAt: string;
}

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || "/api/backend";

export async function fetchBackendHealth(
  signal?: AbortSignal,
): Promise<HealthCheckResult> {
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetch(`${API_BASE}/healthz`, {
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      return {
        reachable: false,
        data: null,
        error: `Backend returned HTTP ${response.status}`,
        checkedAt,
      };
    }
    const data = (await response.json()) as HealthResponse;
    return {
      reachable: true,
      data,
      error: null,
      checkedAt,
    };
  } catch (err) {
    return {
      reachable: false,
      data: null,
      error: err instanceof Error ? err.message : "Backend unreachable",
      checkedAt,
    };
  }
}
