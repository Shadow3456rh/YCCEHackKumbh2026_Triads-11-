import { API_BASE, apiFetch, parseApiError } from "./client";
import type {
  AcquisitionMode,
  AOIInput,
  FetchRequest,
  JobStatus,
  LocalImportRequest,
  LocalImportResponse,
  NormalizedCubeMetadata,
  RefreshRequest,
  SceneListResponse,
  SceneRecord,
  SceneSearchRequest,
  SceneSearchResponse,
  SensorType,
} from "./types";

export interface ListScenesParams {
  sensor?: SensorType;
  acquisition_mode?: AcquisitionMode;
  limit?: number;
  offset?: number;
}

export function listScenes(
  params: ListScenesParams = {},
  signal?: AbortSignal,
): Promise<SceneListResponse> {
  const qs = new URLSearchParams();
  if (params.sensor) qs.set("sensor", params.sensor);
  if (params.acquisition_mode)
    qs.set("acquisition_mode", params.acquisition_mode);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.offset !== undefined) qs.set("offset", String(params.offset));
  const query = qs.toString();
  return apiFetch<SceneListResponse>(
    `/api/v1/scenes${query ? `?${query}` : ""}`,
    { signal },
  );
}

export function getScene(
  sceneId: string,
  signal?: AbortSignal,
): Promise<SceneRecord> {
  return apiFetch<SceneRecord>(
    `/api/v1/scenes/${encodeURIComponent(sceneId)}`,
    { signal },
  );
}

export function searchScenes(
  payload: SceneSearchRequest,
  signal?: AbortSignal,
): Promise<SceneSearchResponse> {
  return apiFetch<SceneSearchResponse>("/api/v1/scenes/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function startFetchJob(
  payload: FetchRequest,
  signal?: AbortSignal,
): Promise<JobStatus> {
  return apiFetch<JobStatus>("/api/v1/ingestion/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function triggerRefresh(
  payload: RefreshRequest,
  signal?: AbortSignal,
): Promise<JobStatus> {
  return apiFetch<JobStatus>("/api/v1/ingestion/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function getJobStatus(
  jobId: string,
  signal?: AbortSignal,
): Promise<JobStatus> {
  return apiFetch<JobStatus>(`/api/v1/jobs/${encodeURIComponent(jobId)}`, {
    signal,
  });
}

export function prepareScene(
  sceneId: string,
  options: { aoi?: AOIInput | null; force?: boolean } = {},
  signal?: AbortSignal,
): Promise<NormalizedCubeMetadata> {
  return apiFetch<NormalizedCubeMetadata>(
    `/api/v1/scenes/${encodeURIComponent(sceneId)}/prepare`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aoi: options.aoi ?? null,
        force: Boolean(options.force),
      }),
      signal,
    },
  );
}

export function importLocalDataset(
  payload: LocalImportRequest,
  signal?: AbortSignal,
): Promise<LocalImportResponse> {
  return apiFetch<LocalImportResponse>("/api/v1/ingestion/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export async function uploadLocalDataset(
  files: File[],
  sensor?: SensorType,
  signal?: AbortSignal,
): Promise<LocalImportResponse> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  if (sensor) {
    form.append("sensor", sensor);
  }

  const response = await fetch(`${API_BASE}/api/v1/ingestion/import/upload`, {
    method: "POST",
    body: form,
    signal,
  });

  if (!response.ok) {
    throw await parseApiError(response);
  }

  return (await response.json()) as LocalImportResponse;
}
