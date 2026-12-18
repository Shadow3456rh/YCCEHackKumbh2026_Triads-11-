import { describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "@/lib/api/client";
import { queryPixel, postAnalysisSummary } from "@/lib/api/runtime";
import { listScenes, prepareScene } from "@/lib/api/scenes";

describe("Typed Backend API Client", () => {
  it("constructs encoded scene, pixel, and summary requests cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [], total: 0 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await listScenes({ sensor: "sentinel2", acquisition_mode: "local", limit: 25 });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/backend/api/v1/scenes?sensor=sentinel2&acquisition_mode=local&limit=25",
      expect.objectContaining({ cache: "no-store" }),
    );

    await queryPixel({
      scene_id: "sentinel2:S2B_TEST",
      lon: 78.912,
      lat: 21.034,
      include_history: true,
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/backend/api/v1/pixel?scene_id=sentinel2%3AS2B_TEST&lon=78.912&lat=21.034&include_history=true",
      expect.objectContaining({ cache: "no-store" }),
    );

    await postAnalysisSummary({ scene_id: "sentinel2:S2B_TEST" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/backend/api/v1/analysis/summary",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
      }),
    );

    await prepareScene("sentinel2:S2B_TEST", { force: true });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/backend/api/v1/scenes/sentinel2%3AS2B_TEST/prepare",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("parses structured FastAPI error_code payloads into ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          detail: {
            error_code: "SCENE_NOT_PREPARED",
            message: "Scene is not normalized yet.",
          },
        }),
      }),
    );

    await expect(apiFetch("/api/v1/pixel?scene_id=abc&lon=0&lat=0")).rejects.toMatchObject({
      name: "ApiError",
      status: 409,
      errorCode: "SCENE_NOT_PREPARED",
      message: "Scene is not normalized yet.",
    } satisfies Partial<ApiError>);
  });

  it("forwards AbortSignal to fetch calls", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    vi.stubGlobal("fetch", fetchMock);

    await queryPixel(
      { scene_id: "sentinel2:S2B_TEST", lon: 78.9, lat: 21.0 },
      controller.signal,
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: controller.signal }),
    );
  });
});
