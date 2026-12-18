import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SpectralMicroscopePage from "@/app/(atlas)/microscope/page";
import { AppShell } from "@/components/shell/AppShell";
import type { PixelResponse } from "@/lib/api/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/microscope",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("maplibre-gl", () => ({
  default: {
    Map: class {
      on() {}
      addControl() {}
      remove() {}
    },
    NavigationControl: class {},
  },
}));

const MOCK_SCENE = {
  scene_id: "sentinel2:S2B_MSIL2A_20260115_TEST",
  sensor: "sentinel2",
  product: "S2MSI2A",
  version: "05.00",
  source_item_id: "S2B_MSIL2A_20260115_TEST",
  collection_id: "sentinel-2-l2a",
  acquisition_mode: "local",
  acquired_at: "2026-01-15T05:20:49Z",
  ingested_at: "2026-01-15T10:00:00Z",
  footprint_geojson: {
    type: "Polygon",
    coordinates: [
      [
        [78.75, 20.85],
        [79.05, 20.85],
        [79.05, 21.15],
        [78.75, 21.15],
        [78.75, 20.85],
      ],
    ],
  },
  bbox: [78.75, 20.85, 79.05, 21.15],
  crs: "EPSG:32644",
  cloud_cover_pct: 5.2,
  aoi_coverage_pct: 100.0,
  fully_covers_aoi: true,
  native_resolutions: { B04: 10, B05: 20, B08: 10, B8A: 20 },
  bands: ["B01", "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B09", "B11", "B12"],
  assets: [],
  local_artifact_ids: [],
  manifest_path: null,
  status: "fetched_raw",
  quality_warnings: [],
  is_derived_crop: true,
  provenance_source: "local_test",
  scale_offset: {},
  pipeline_version: "0.6.0",
};

function makePixelPayload(overrides: Partial<PixelResponse> = {}): PixelResponse {
  return {
    scene_id: MOCK_SCENE.scene_id,
    sensor: "sentinel2",
    acquired_at: "2026-01-15T05:20:49Z",
    ingested_at: "2026-01-15T10:00:00Z",
    lon: 78.9,
    lat: 21.0,
    row: 120,
    col: 240,
    crs: "EPSG:32644",
    native_resolution: { B04: 10, B05: 20 },
    analysis_resolution: 20,
    covered: true,
    analysis_status: "ok",
    rejection_reasons: [],
    quality_class: 4,
    quality_label: "VEGETATION",
    samples: [
      { band_id: "B02", wavelength_nm: 490, reflectance: 0.041, quality_flags: ["ok"] },
      { band_id: "B04", wavelength_nm: 665, reflectance: 0.062, quality_flags: ["ok"] },
      { band_id: "B05", wavelength_nm: 705, reflectance: 0.115, quality_flags: ["ok"] },
      { band_id: "B08", wavelength_nm: 842, reflectance: 0.348, quality_flags: ["ok"] },
      { band_id: "B8A", wavelength_nm: 865, reflectance: 0.362, quality_flags: ["ok"] },
      { band_id: "B11", wavelength_nm: 1610, reflectance: null, quality_flags: ["nodata"] },
    ],
    indices: {
      ndvi: 0.6975,
      ndre: 0.5178,
      ndmi: null,
      ci_red_edge: 2.1478,
      bsi: -0.25,
      sam_angle: 0.0812,
      red_edge_slope: 0.0018,
    },
    severity: {
      score: 18.4,
      scale: "0-100",
      category: "healthy",
      contributing_factors: ["nominal red-edge slope"],
      uncertainty_note: "Sentinel-2 discrete 20m analysis grid.",
    },
    reference: {
      source: "dev_healthy_crop_median_v1",
      wavelengths_nm: [490, 665, 705, 842, 865, 1610],
      reflectance: [0.038, 0.045, 0.12, 0.39, 0.41, 0.19],
    },
    temporal_observations: [
      {
        scene_id: MOCK_SCENE.scene_id,
        acquired_at: "2026-01-15T05:20:49Z",
        valid_observation: true,
        ndvi: 0.6975,
        ndre: 0.5178,
        ndmi: null,
        sam_angle: 0.0812,
        severity_0_100: 18.4,
        rejection_reasons: [],
      },
    ],
    config_version: "0.5.0-dev-frozen",
    timing_ms: 8.4,
    ...overrides,
  };
}

describe("Spectral Microscope Component Behavior", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("renders raw spectra with null gaps and retains raw measurements on excluded pixels", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/healthz")) {
          return {
            ok: true,
            json: async () => ({
              status: "ok",
              service: "SpectraEarth API",
              version: "0.1.0",
              pipeline_version: "0.6.0",
              timestamp: "2026-12-18T00:00:00Z",
              uptime_seconds: 1,
              data_dir_exists: true,
              credentials_configured: { earthdata: false, planetary_computer_key: false },
              sources: [],
            }),
          };
        }
        if (url.includes("/api/v1/scenes")) {
          return { ok: true, json: async () => ({ items: [MOCK_SCENE], total: 1 }) };
        }
        if (url.includes("/metadata")) {
          return {
            ok: true,
            json: async () => ({
              scene_id: MOCK_SCENE.scene_id,
              sensor: "sentinel2",
              acquired_at: "2026-01-15T05:20:49Z",
              crs: "EPSG:32644",
              bbox_wgs84: [78.75, 20.85, 79.05, 21.15],
              min_zoom: 8,
              max_zoom: 15,
              tile_size: 256,
              pipeline_version: "0.6.0",
              config_version: "0.5.0",
              layers: [],
            }),
          };
        }
        if (url.includes("/analysis/summary")) {
          return {
            ok: true,
            json: async () => ({
              scene_id: MOCK_SCENE.scene_id,
              sensor: "sentinel2",
              acquired_at: "2026-01-15T05:20:49Z",
              analysis_resolution_m: 20,
              total_pixels: 100,
              valid_observation_pixels: 80,
              eligible_pixels: 75,
              excluded_pixels: 25,
              analyzed_area_ha: 3.0,
              potential_stress_area_ha: 0.5,
              severe_stress_area_ha: 0.1,
              usable_coverage_pct: 80,
              eligible_coverage_pct: 75,
              severity_counts: { healthy: 60 },
              exclusion_reason_counts: { cloud: 20 },
              naive_baseline_flagged_pixels: 12,
              config_version: "0.5.0",
              timing_ms: 4.1,
            }),
          };
        }
        if (url.includes("/api/v1/pixel")) {
          const excluded = url.includes("78.95");
          const payload = excluded
            ? makePixelPayload({
                lon: 78.95,
                lat: 21.05,
                analysis_status: "excluded",
                rejection_reasons: ["scl_cloud_high_probability"],
                quality_label: "CLOUD_HIGH_PROBABILITY",
                indices: {
                  ndvi: null,
                  ndre: null,
                  ndmi: null,
                  ci_red_edge: null,
                  bsi: null,
                  sam_angle: null,
                  red_edge_slope: null,
                },
                severity: {
                  score: null,
                  scale: "0-100",
                  category: null,
                  contributing_factors: [],
                  uncertainty_note: "Excluded due to cloud mask.",
                },
              })
            : makePixelPayload();
          return { ok: true, json: async () => payload };
        }
        return { ok: false, status: 404, json: async () => ({ detail: "Not found" }) };
      }),
    );

    render(
      <AppShell>
        <SpectralMicroscopePage />
      </AppShell>,
    );

    const sceneSelect = await screen.findByLabelText("Satellite Image");
    await waitFor(() =>
      expect(sceneSelect.querySelectorAll("option").length).toBeGreaterThan(1),
    );
    fireEvent.change(sceneSelect, { target: { value: MOCK_SCENE.scene_id } });

    fireEvent.change(screen.getByLabelText("Pixel longitude"), {
      target: { value: "78.90" },
    });
    fireEvent.change(screen.getByLabelText("Pixel latitude"), {
      target: { value: "21.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Inspect Pixel" }));

    await waitFor(() =>
      expect(screen.getByTestId("spectral-plot")).toBeInTheDocument(),
    );
    const points = screen.getAllByTestId("spectral-point");
    expect(points).toHaveLength(6);
    expect(points[5]).toHaveAttribute("data-band-id", "B11");
    expect(points[5]).toHaveAttribute("data-reflectance", "null");
    expect(screen.getAllByText("0.6975").length).toBeGreaterThanOrEqual(1);

    // Now query an excluded cloud coordinate and ensure raw spectrum stays visible.
    fireEvent.change(screen.getByLabelText("Pixel longitude"), {
      target: { value: "78.95" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Inspect Pixel" }));

    await waitFor(() =>
      expect(screen.getByText("Pixel excluded")).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/scl_cloud_high_probability/),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("spectral-point")).toHaveLength(6);
  });

  it("discards stale out-of-order pixel responses when a newer request resolves first", async () => {
    const deferred: { resolve?: (val: Response) => void } = {};

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/healthz")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              status: "ok",
              service: "SpectraEarth API",
              version: "0.1.0",
              pipeline_version: "0.6.0",
              timestamp: "2026-12-18T00:00:00Z",
              uptime_seconds: 1,
              data_dir_exists: true,
              credentials_configured: { earthdata: false, planetary_computer_key: false },
              sources: [],
            }),
          });
        }
        if (url.includes("/api/v1/scenes")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ items: [MOCK_SCENE], total: 1 }),
          });
        }
        if (url.includes("/metadata")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              scene_id: MOCK_SCENE.scene_id,
              sensor: "sentinel2",
              acquired_at: "2026-01-15T05:20:49Z",
              crs: "EPSG:32644",
              bbox_wgs84: [78.75, 20.85, 79.05, 21.15],
              min_zoom: 8,
              max_zoom: 15,
              tile_size: 256,
              pipeline_version: "0.6.0",
              config_version: "0.5.0",
              layers: [],
            }),
          });
        }
        if (url.includes("/analysis/summary")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              scene_id: MOCK_SCENE.scene_id,
              sensor: "sentinel2",
              acquired_at: "2026-01-15T05:20:49Z",
              analysis_resolution_m: 20,
              total_pixels: 100,
              valid_observation_pixels: 80,
              eligible_pixels: 75,
              excluded_pixels: 25,
              analyzed_area_ha: 3.0,
              potential_stress_area_ha: 0.5,
              severe_stress_area_ha: 0.1,
              usable_coverage_pct: 80,
              eligible_coverage_pct: 75,
              severity_counts: { healthy: 60 },
              exclusion_reason_counts: {},
              naive_baseline_flagged_pixels: 10,
              config_version: "0.5.0",
              timing_ms: 3.0,
            }),
          });
        }
        if (url.includes("lon=78.81")) {
          return new Promise<Response>((resolve) => {
            deferred.resolve = resolve;
          });
        }
        if (url.includes("lon=78.92")) {
          return Promise.resolve({
            ok: true,
            json: async () =>
              makePixelPayload({
                lon: 78.92,
                lat: 21.02,
                indices: {
                  ndvi: 0.4444,
                  ndre: 0.2222,
                  ndmi: 0.1111,
                  ci_red_edge: 1.0,
                  bsi: -0.1,
                  sam_angle: 0.1234,
                  red_edge_slope: 0.001,
                },
              }),
          });
        }
        return Promise.resolve({
          ok: false,
          status: 404,
          json: async () => ({ detail: "Not found" }),
        });
      }),
    );

    render(
      <AppShell>
        <SpectralMicroscopePage />
      </AppShell>,
    );

    const sceneSelect = await screen.findByLabelText("Satellite Image");
    await waitFor(() =>
      expect(sceneSelect.querySelectorAll("option").length).toBeGreaterThan(1),
    );
    fireEvent.change(sceneSelect, { target: { value: MOCK_SCENE.scene_id } });

    // Trigger slow request #1
    fireEvent.change(screen.getByLabelText("Pixel longitude"), {
      target: { value: "78.81" },
    });
    fireEvent.change(screen.getByLabelText("Pixel latitude"), {
      target: { value: "21.01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Inspect Pixel" }));

    // Trigger fast request #2 immediately before #1 resolves
    fireEvent.change(screen.getByLabelText("Pixel longitude"), {
      target: { value: "78.92" },
    });
    fireEvent.change(screen.getByLabelText("Pixel latitude"), {
      target: { value: "21.02" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Inspect Pixel" }));

    await waitFor(() =>
      expect(screen.getAllByText("0.4444").length).toBeGreaterThanOrEqual(1),
    );

    // Resolve delayed request #1 late with distinct stale value 0.9999
    deferred.resolve?.({
      ok: true,
      json: async () =>
        makePixelPayload({
          lon: 78.81,
          lat: 21.01,
          indices: {
            ndvi: 0.9999,
            ndre: 0.8888,
            ndmi: 0.7777,
            ci_red_edge: 2.0,
            bsi: -0.3,
            sam_angle: 0.05,
            red_edge_slope: 0.002,
          },
        }),
    } as unknown as Response);

    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getAllByText("0.4444").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("0.9999")).not.toBeInTheDocument();
  });
});
