import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(atlas)/page";
import { AppShell } from "@/components/shell/AppShell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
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

describe("Scientific Atlas Shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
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
              uptime_seconds: 1.2,
              data_dir_exists: true,
              credentials_configured: {
                earthdata: false,
                planetary_computer_key: false,
              },
              sources: [
                {
                  id: "sentinel-2-l2a",
                  label: "Sentinel-2 L2A",
                  collection: "sentinel-2-l2a",
                  status: "available",
                  detail: "STAC public catalog reachable",
                  last_checked_at: null,
                },
                {
                  id: "nasa-emit-l2a",
                  label: "NASA EMIT L2A",
                  collection: "C2408750690-LPCLOUD",
                  status: "not_configured",
                  detail: "Credentials not configured",
                  last_checked_at: null,
                },
              ],
            }),
          };
        }
        if (url.includes("/api/v1/scenes")) {
          return {
            ok: true,
            json: async () => ({
              items: [],
              total: 0,
            }),
          };
        }
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: "Not found" }),
        };
      }),
    );
  });

  it("renders exactly four primary navigation links in the specified order", async () => {
    render(
      <AppShell>
        <OverviewPage />
      </AppShell>,
    );

    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    const links = within(nav).getAllByRole("link");

    expect(links).toHaveLength(4);
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      "Overview",
      "Data Explorer",
      "Spectral Microscope",
      "District Reports",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/",
      "/explorer",
      "/microscope",
      "/reports",
    ]);
    expect(links[0]).toHaveAttribute("aria-current", "page");
    await waitFor(() =>
      expect(screen.getByText("API ready")).toBeInTheDocument(),
    );
  });

  it("collapses and expands the desktop sidebar cleanly", async () => {
    render(
      <AppShell>
        <OverviewPage />
      </AppShell>,
    );

    await waitFor(() =>
      expect(screen.getByText("API ready")).toBeInTheDocument(),
    );

    const collapseBtn = screen.getByRole("button", {
      name: "Collapse sidebar",
    });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(collapseBtn);

    const expandBtn = screen.getByRole("button", {
      name: "Expand sidebar",
    });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("displays honest unanalyzed Overview states and updates shared region/mode controls", async () => {
    render(
      <AppShell>
        <OverviewPage />
      </AppShell>,
    );

    await waitFor(() =>
      expect(screen.getByText("API ready")).toBeInTheDocument(),
    );

    expect(screen.getAllByText("Not analyzed")).toHaveLength(4);
    expect(
      screen.getAllByText(/No image selected/).length,
    ).toBeGreaterThanOrEqual(1);

    // Centralized Satellite Sources selector defaults to Sentinel-2 L2A and warns when switching to empty satellite
    const s2Btn = screen.getByRole("button", { name: /Sentinel-2 L2A/ });
    expect(s2Btn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: /Landsat 8\/9 L2/ }),
    ).not.toBeInTheDocument();

    const emitBtn = screen.getByRole("button", { name: /NASA EMIT L2A/ });
    fireEvent.click(emitBtn);
    expect(emitBtn).toHaveAttribute("aria-pressed", "true");

    await waitFor(() =>
      expect(
        screen.getByText("No saved NASA EMIT L2A data yet"),
      ).toBeInTheDocument(),
    );
  });
});
