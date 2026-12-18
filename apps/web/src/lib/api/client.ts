/**
 * Shared typed HTTP client helpers for calling the FastAPI backend via /api/backend.
 */

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || "/api/backend";

export class ApiError extends Error {
  readonly status: number;
  readonly errorCode: string | null;

  constructor(message: string, status: number, errorCode: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.errorCode = errorCode;
  }
}

interface ErrorDetailPayload {
  detail?:
    | string
    | {
        error_code?: string;
        message?: string;
      };
  message?: string;
}

export async function parseApiError(response: Response): Promise<ApiError> {
  let message = `Backend returned HTTP ${response.status}`;
  let errorCode: string | null = null;

  try {
    const body = (await response.json()) as ErrorDetailPayload;
    if (typeof body.detail === "string") {
      message = body.detail;
    } else if (body.detail && typeof body.detail === "object") {
      if (body.detail.message) {
        message = body.detail.message;
      }
      if (body.detail.error_code) {
        errorCode = body.detail.error_code;
      }
    } else if (typeof body.message === "string") {
      message = body.message;
    }
  } catch {
    // Keep default HTTP status message if error body is non-JSON.
  }

  return new ApiError(message, response.status, errorCode);
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
  });

  if (!response.ok) {
    throw await parseApiError(response);
  }

  return (await response.json()) as T;
}
