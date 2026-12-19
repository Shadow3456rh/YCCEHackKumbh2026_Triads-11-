"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Database,
  FileBarChart2,
  LayoutDashboard,
  Microscope,
  PanelLeftClose,
  PanelLeftOpen,
  Satellite,
  X,
} from "lucide-react";
import { ATLAS_NAV_ITEMS, NASA_NAV_ITEMS, type NavItem } from "./nav-items";
import { useAtlas } from "@/lib/state/atlas-context";

function NavIcon({ id }: { id: NavItem["id"] }) {
  switch (id) {
    case "overview":
      return <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case "explorer":
      return <Database className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case "microscope":
      return <Microscope className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case "reports":
      return <FileBarChart2 className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

function OrbitalMark() {
  return (
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-black shadow-sm">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="12" cy="12" r="9" stroke="#FFFFFF" strokeWidth="1.5" />
        <ellipse
          cx="12"
          cy="12"
          rx="10.5"
          ry="4.2"
          transform="rotate(-24 12 12)"
          stroke="#7DD3FC"
          strokeWidth="1.4"
        />
        <circle cx="12" cy="12" r="2.3" fill="#7DD3FC" />
      </svg>
    </span>
  );
}

function formatSourceStatusLabel(status: string | undefined): string {
  switch (status) {
    case "available":
      return "Catalog ready";
    case "phase_01_pending":
      return "Phase 01 pending";
    case "not_configured":
      return "Credentials unset";
    case "unavailable":
      return "Unavailable";
    default:
      return "Checking backend";
  }
}

function formatSensorSummary(
  scenesCount: number,
  latestAcquired: string | null,
  status: string | undefined,
  reachable: boolean,
): string {
  if (!reachable) {
    return "API offline";
  }
  if (scenesCount > 0 && latestAcquired) {
    return `${scenesCount} indexed · ${latestAcquired.slice(0, 10)}`;
  }
  return formatSourceStatusLabel(status);
}

function SidebarContent({
  collapsed,
  onNavigate,
  mobileCloseButton,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  mobileCloseButton?: boolean;
}) {
  const pathname = usePathname();
  const { toggleSidebar, health, scenes, selectedSensor, selectSatellite } =
    useAtlas();

  const sentinelSource = health?.data?.sources.find(
    (s) => s.id === "sentinel-2-l2a",
  );
  const emitSource = health?.data?.sources.find(
    (s) => s.id === "nasa-emit-l2a",
  );
  const landsatSource = health?.data?.sources.find(
    (s) => s.id === "landsat-c2-l2",
  );

  const s2Scenes = scenes.filter((s) => s.sensor === "sentinel2");
  const emitScenes = scenes.filter((s) => s.sensor === "emit");
  const landsatScenes = scenes.filter((s) => s.sensor === "landsat");
  const latestS2 = s2Scenes[0]?.acquired_at ?? null;
  const latestEmit = emitScenes[0]?.acquired_at ?? null;
  const latestLandsat = landsatScenes[0]?.acquired_at ?? null;

  const s2Online = Boolean(health?.reachable);
  const emitReady =
    Boolean(health?.reachable) &&
    (emitSource?.status === "available" || emitScenes.length > 0);
  const landsatReady =
    Boolean(health?.reachable) &&
    (landsatSource?.status === "available" || landsatScenes.length > 0);

  return (
    <div className="flex min-h-full flex-col justify-between bg-atlas-spaceDeep bg-[radial-gradient(ellipse_at_top_left,rgba(56,189,248,0.16),transparent_58%)] text-white">
      <div>
        <div
          className={`flex h-16 items-center border-b border-atlas-spaceBorder px-3 ${
            collapsed ? "justify-center" : "justify-between"
          }`}
        >
          {collapsed && !mobileCloseButton ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-expanded={false}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="group relative inline-flex h-8 w-8 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow"
            >
              <span className="transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0">
                <OrbitalMark />
              </span>
              <span className="absolute inset-0 flex items-center justify-center rounded-lg border border-atlas-spaceBorder bg-atlas-spaceMid text-slate-200 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              </span>
            </button>
          ) : (
            <Link
              href="/"
              onClick={onNavigate}
              aria-label="SpectraEarth Overview"
              title="SpectraEarth"
              className="flex items-center gap-2.5 rounded-md px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow"
            >
              <OrbitalMark />
              {!collapsed && (
                <div className="leading-tight">
                  <span className="block font-heading text-sm font-semibold tracking-tight text-white">
                    SpectraEarth
                  </span>
                </div>
              )}
            </Link>
          )}

          {mobileCloseButton ? (
            <button
              type="button"
              onClick={onNavigate}
              aria-label="Close navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-atlas-spaceBorder text-slate-300 transition-colors hover:bg-atlas-spaceMid hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            !collapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-expanded={true}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-atlas-spaceBorder text-slate-300 transition-colors hover:bg-atlas-spaceMid hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow"
              >
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              </button>
            )
          )}
        </div>

        <nav aria-label="Primary navigation" className="relative p-2.5">
          {(() => {
            const activeIndex = ATLAS_NAV_ITEMS.findIndex((item) =>
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href),
            );
            return (
              <div className="relative flex flex-col gap-1">
                {activeIndex >= 0 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-10 rounded-xl bg-white/[0.12] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                    style={{
                      transform: `translateY(${activeIndex * 44}px)`,
                    }}
                  />
                )}
                {ATLAS_NAV_ITEMS.map((item) => {
                  const isActive =
                    item.href === "/"
                      ? pathname === "/"
                      : pathname.startsWith(item.href);

                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={isActive ? "page" : undefined}
                      aria-label={item.label}
                      title={collapsed ? item.label : undefined}
                      className={`relative z-10 flex h-10 items-center gap-3 rounded-xl px-2.5 text-sm font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow ${
                        collapsed ? "justify-center" : ""
                      } ${
                        isActive
                          ? "text-white"
                          : "text-slate-300 hover:bg-white/5 hover:text-white"
                      }`}
                    >
                      <span
                        className={`transition-colors duration-200 ${
                          isActive ? "text-atlas-spaceGlow" : "text-slate-400"
                        }`}
                      >
                        <NavIcon id={item.id} />
                      </span>
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            );
          })()}
        </nav>

        {/* Separate NASA EMIT Hyperspectral Dataset Dashboard section */}
        <div className="border-t border-atlas-spaceBorder/80 px-2.5 py-2.5">
          {!collapsed && (
            <div className="mb-1.5 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wider text-sky-300/80">
              <span>NASA Dataset</span>
              <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-atlas-spaceGlow">
                EMIT
              </span>
            </div>
          )}
          <nav aria-label="NASA dataset dashboard" className="relative">
            {(() => {
              const nasaActiveIdx = NASA_NAV_ITEMS.findIndex((item) =>
                (item.href as string) === "/nasa"
                  ? pathname === "/nasa"
                  : pathname.startsWith(item.href),
              );
              return (
                <div className="relative flex flex-col gap-1">
                  {nasaActiveIdx >= 0 && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-9 rounded-xl bg-white/[0.12] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                      style={{
                        transform: `translateY(${nasaActiveIdx * 40}px)`,
                      }}
                    />
                  )}
                  {NASA_NAV_ITEMS.map((item) => {
                    const isActive =
                      (item.href as string) === "/nasa"
                        ? pathname === "/nasa"
                        : pathname.startsWith(item.href);

                    return (
                      <Link
                        key={`nasa-${item.id}`}
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={isActive ? "page" : undefined}
                        aria-label={`NASA ${item.label}`}
                        title={collapsed ? `NASA ${item.label}` : undefined}
                        className={`relative z-10 flex h-9 items-center gap-3 rounded-xl px-2.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow ${
                          collapsed ? "justify-center" : ""
                        } ${
                          isActive
                            ? "text-white"
                            : "text-slate-300 hover:bg-white/5 hover:text-white"
                        }`}
                      >
                        <span
                          className={`transition-colors duration-200 ${
                            isActive ? "text-atlas-spaceGlow" : "text-slate-400"
                          }`}
                        >
                          <NavIcon id={item.id} />
                        </span>
                        {!collapsed && (
                          <span className="truncate">{item.label}</span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              );
            })()}
          </nav>
        </div>
      </div>

      <div className="border-t border-atlas-spaceBorder p-3">
        {collapsed ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Satellite sources: Sentinel-2 L2A, NASA EMIT L2A, and Landsat 8/9. Expand sidebar for details."
              title="Satellite sources: Sentinel-2, NASA EMIT & Landsat 8/9"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-atlas-spaceBorder bg-atlas-spaceMid text-atlas-spaceGlow hover:bg-atlas-spaceMid/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow"
            >
              <Satellite className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <section aria-label="Satellite sources" className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300/80">
              <Satellite className="h-3.5 w-3.5 text-atlas-spaceGlow" aria-hidden="true" />
              <span>Satellite Sources</span>
            </div>

            <div className="space-y-1.5" role="group" aria-label="Select satellite source">
              {(
                [
                  {
                    id: "sentinel2" as const,
                    name: "Sentinel-2 L2A",
                    res: "10–20 m",
                    role: "Early leaf stress & field detail",
                    count: s2Scenes.length,
                    latest: latestS2,
                    status: sentinelSource?.status,
                    online: s2Online,
                  },
                  {
                    id: "emit" as const,
                    name: "NASA EMIT L2A",
                    res: "60 m",
                    role: "285-band deep diagnosis",
                    count: emitScenes.length,
                    latest: latestEmit,
                    status: emitSource?.status,
                    online: emitReady,
                  },
                  {
                    id: "landsat" as const,
                    name: "Landsat 8/9 L2",
                    res: "30 m",
                    role: "Cloud-gap fill & thermal",
                    count: landsatScenes.length,
                    latest: latestLandsat,
                    status: landsatSource?.status,
                    online: landsatReady,
                  },
                ]
              ).map((sat) => {
                const active = selectedSensor === sat.id;
                return (
                  <button
                    key={sat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectSatellite(sat.id)}
                    className={`w-full rounded-2xl p-2.5 text-left text-xs transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow ${
                      active
                        ? "bg-white/15"
                        : "bg-white/5 hover:bg-white/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 font-medium text-white">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            sat.online ? "bg-atlas-spaceGlow" : "bg-slate-400"
                          }`}
                        />
                        {sat.name}
                      </span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                          active
                            ? "bg-atlas-spaceGlow text-atlas-spaceDeep"
                            : "bg-white/10 text-sky-200/80"
                        }`}
                      >
                        {active ? "Active" : sat.res}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-sky-200/75">
                      {sat.role}
                    </p>
                    <p className="tabular-mono mt-0.5 text-[10px] text-slate-300/90">
                      {formatSensorSummary(
                        sat.count,
                        sat.latest,
                        sat.status,
                        Boolean(health?.reachable),
                      )}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 340;
const DEFAULT_SIDEBAR_WIDTH = 260;

export function Sidebar() {
  const { sidebarCollapsed, mobileNavOpen, setMobileNavOpen } = useAtlas();
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    if (!isResizing) return;
    const onMouseMove = (event: MouseEvent) => {
      const clamped = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, event.clientX),
      );
      setSidebarWidth(clamped);
    };
    const onMouseUp = () => setIsResizing(false);

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [isResizing]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen, setMobileNavOpen]);

  return (
    <>
      <aside
        aria-label="Workspace sidebar"
        style={sidebarCollapsed ? undefined : { width: `${sidebarWidth}px` }}
        className={`sticky top-0 hidden h-screen max-h-screen shrink-0 overflow-y-auto overflow-x-hidden border-r border-atlas-spaceBorder bg-atlas-spaceDeep lg:block ${
          isResizing ? "" : "transition-[width] duration-150"
        } ${sidebarCollapsed ? "w-16" : ""}`}
      >
        <SidebarContent collapsed={sidebarCollapsed} />
        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onMouseDown={(e) => {
              e.preventDefault();
              setIsResizing(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                setSidebarWidth((w) => Math.max(MIN_SIDEBAR_WIDTH, w - 12));
              } else if (e.key === "ArrowRight") {
                setSidebarWidth((w) => Math.min(MAX_SIDEBAR_WIDTH, w + 12));
              }
            }}
            className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-atlas-spaceGlow/40 focus-visible:bg-atlas-spaceGlow/60 focus-visible:outline-none"
          />
        )}
      </aside>

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation drawer"
        >
          <div
            className="fixed inset-0 bg-atlas-text/25"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 max-w-[85vw] border-r border-atlas-spaceBorder bg-atlas-spaceDeep shadow-lg">
            <SidebarContent
              collapsed={false}
              mobileCloseButton
              onNavigate={() => setMobileNavOpen(false)}
            />
          </aside>
        </div>
      )}
    </>
  );
}
