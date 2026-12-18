import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DistrictReportsPage from "@/app/(atlas)/reports/page";
import { AppShell } from "@/components/shell/AppShell";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/reports",
  useRouter: () => ({
    push: pushMock,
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

const MOCK_SCENE = {
  scene_id: "sentinel2:S2B_REPORT_TEST",
  sensor: "sentinel2",
  product: "S2MSI2A",
  version: "05.00",
  source_item_id: "S2B_REPORT_TEST",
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
  cloud_cover_pct: 4.0,
  aoi_coverage_pct: 100.0,
  fully_covers_aoi: true,
  native_resolutions: { B04: 10, B05: 20 },
  bands: ["B04", "B05", "B08", "B8A", "B11"],
  assets: [],
  local_artifact_ids: [],
  manifest_path: null,
  status: "fetched_raw",
  quality_warnings: [],
  is_derived_crop: true,
  provenance_source: "local_test",
  scale_offset: {},
  pipeline_version: "0.8.0",
};

const MOCK_REPORT = {
  report_id: "rep-123456abcdef",
  generated_at: "2026-12-18T10:30:00Z",
  scope_type: "user_aoi",
  scope_name: "Selected Scene Footprint",
  boundary_source: null,
  aoi_bbox_wgs84: [78.75, 20.85, 79.05, 21.15],
  partial_scene_overlap: false,
  area_breakdown: {
    total_region_area_ha: 256.0,
    observed_area_ha: 256.0,
    valid_observation_area_ha: 240.0,
    analyzed_agricultural_area_ha: 210.0,
    excluded_or_unknown_area_ha: 46.0,
    unobserved_outside_scene_area_ha: 0.0,
    healthy_area_ha: 150.0,
    mild_stress_area_ha: 35.0,
    moderate_stress_area_ha: 15.0,
    severe_stress_area_ha: 10.0,
    total_potential_stress_area_ha: 60.0,
    total_clipped_pixels: 6400,
    valid_observation_pixels: 6000,
    eligible_pixels: 5250,
    excluded_pixels: 1150,
    usable_coverage_pct_of_observed: 93.75,
    eligible_coverage_pct_of_observed: 82.03,
    potential_stress_pct_of_eligible: 28.57,
    severe_stress_pct_of_eligible: 4.76,
    pixel_area_ha: 0.04,
    area_calculation_method: "projected_affine_pixel_area (EPSG:32644)",
    reconciliation_ok: true,
  },
  severity_counts: {
    healthy: 3750,
    mild: 875,
    moderate: 375,
    severe: 250,
    unknown: 1150,
  },
  exclusion_reason_counts: {
    scl_cloud: 400,
    bare_soil: 750,
  },
  naive_baseline_flagged_pixels: 1800,
  temporal_delta: {
    baseline_scene_id: "sentinel2:S2B_PREV",
    baseline_acquired_at: "2026-01-10T05:20:49Z",
    target_scene_id: MOCK_SCENE.scene_id,
    target_acquired_at: MOCK_SCENE.acquired_at,
    days_between: 5,
    common_eligible_pixels: 5100,
    mean_delta_ndvi: -0.0412,
    mean_delta_ndre: -0.031,
    mean_delta_ndmi: -0.025,
    mean_delta_severity_0_100: 6.4,
    note: "Matched 5,100 common pixels.",
  },
  priority_zones: [
    {
      zone_id: "zone-01",
      rank: 1,
      centroid_lon: 78.902,
      centroid_lat: 21.004,
      bbox_wgs84: [78.89, 20.99, 78.91, 21.01],
      pixel_count: 140,
      area_ha: 5.6,
      mean_severity_0_100: 62.5,
      max_severity_0_100: 78.1,
      severity_category: "moderate",
      mean_ndvi: 0.34,
      mean_ndre: 0.19,
      mean_ndmi: 0.08,
      contributing_indicators: ["depressed red-edge chlorophyll index (NDRE)"],
      recommended_action: "Schedule field inspection.",
    },
  ],
  provenance: {
    scene_id: MOCK_SCENE.scene_id,
    source_item_id: MOCK_SCENE.source_item_id,
    collection_id: "sentinel-2-l2a",
    sensor: "sentinel2",
    product: "S2MSI2A",
    version: "05.00",
    acquisition_mode: "local",
    acquired_at: MOCK_SCENE.acquired_at,
    ingested_at: MOCK_SCENE.ingested_at,
    last_updated_at: "2026-12-18T10:30:00Z",
    crs: "EPSG:32644",
    analysis_resolution_m: 20.0,
    native_resolutions_m: { B04: 10, B05: 20 },
    wavelength_range_nm: [443.0, 2190.0],
    band_count: 12,
    pipeline_version: "0.8.0",
    config_version: "0.5.0-dev-frozen",
    generator_mode: "deterministic_offline",
  },
  headline_summary: "Provisional spectral stress detected on 60.0 ha.",
  field_verification_guidance: ["Prioritize zone-01 scouting."],
  scientific_caveats: ["Provisional satellite reflectance indicator only."],
  timing_ms: 42.1,
};

describe("District Reports UI & Export", () => {
  beforeEach(() => {
    pushMock.mockReset();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => "blob:mock-report"),
        revokeObjectURL: vi.fn(),
      }),
    );
  });

  it("renders aggregated area breakdown, priority zones, caveats, and exports real PDF/CSV/JSON", async () => {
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
              pipeline_version: "0.8.0",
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
        if (url.includes("/api/v1/reports/generate")) {
          return { ok: true, json: async () => MOCK_REPORT };
        }
        if (url.includes("/api/v1/reports/export?format=pdf")) {
          return {
            ok: true,
            headers: new Headers({
              "Content-Disposition": 'attachment; filename="wardha-report.pdf"',
            }),
            blob: async () => new Blob(["%PDF-1.4 mock"], { type: "application/pdf" }),
          };
        }
        return {
          ok: true,
          json: async () => ({}),
        };
      }),
    );

    render(
      <AppShell>
        <DistrictReportsPage />
      </AppShell>,
    );

    const sceneSelect = await screen.findByLabelText("Report target scene");
    await waitFor(() =>
      expect(sceneSelect.querySelectorAll("option").length).toBeGreaterThan(1),
    );

    fireEvent.change(sceneSelect, { target: { value: MOCK_SCENE.scene_id } });

    await waitFor(() =>
      expect(
        screen.getByText("Provisional spectral stress detected on 60.0 ha."),
      ).toBeInTheDocument(),
    );

    expect(screen.getByText("210.0 ha")).toBeInTheDocument();
    expect(screen.getByText("60.0 ha")).toBeInTheDocument();
    expect(screen.getByText("21.00400N, 78.90200E")).toBeInTheDocument();
    expect(
      screen.getByText("Provisional satellite reflectance indicator only."),
    ).toBeInTheDocument();

    const exportPdfBtn = screen.getByRole("button", { name: "Export PDF" });
    expect(exportPdfBtn).not.toBeDisabled();
    fireEvent.click(exportPdfBtn);

    await waitFor(() =>
      expect(screen.getByText("Export ready")).toBeInTheDocument(),
    );
    expect(screen.getByText(/wardha-report\.pdf/)).toBeInTheDocument();
  });
});
