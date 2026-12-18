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
import { ATLAS_NAV_ITEMS, type NavItem } from "./nav-items";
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
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-atlas-spaceBorder bg-atlas-spaceMid">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0 text-atlas-spaceGlow"
      >
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
        <ellipse
          cx="12"
          cy="12"
          rx="10.5"
          ry="4.2"
          transform="rotate(-24 12 12)"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <circle cx="12" cy="12" r="2.3" fill="currentColor" />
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
  const { toggleSidebar, health, scenes } = useAtlas();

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
                  <span className="block font-mono text-[10px] uppercase tracking-wider text-sky-300/80">
                    SDG-01 Atlas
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

        <nav aria-label="Primary navigation" className="space-y-1 p-2.5">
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
                className={`flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-spaceGlow ${
                  collapsed ? "justify-center" : ""
                } ${
                  isActive
                    ? "border border-atlas-spaceGlow/40 bg-atlas-spaceMid text-white shadow-[0_0_0_1px_rgba(56,189,248,0.18)]"
                    : "border border-transparent text-slate-300 hover:bg-white/5 hover:text-white"
                }`}
              >
                <span className={isActive ? "text-atlas-spaceGlow" : "text-slate-400"}>
                  <NavIcon id={item.id} />
                </span>
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>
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

            <div className="space-y-2 rounded-2xl border border-atlas-spaceBorder/80 bg-atlas-spaceMid/85 p-3 text-xs">
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 font-medium text-white">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        s2Online ? "bg-atlas-spaceGlow" : "bg-slate-400"
                      }`}
                    />
                    Sentinel-2 L2A
                  </span>
                  <span className="tabular-mono text-[11px] text-sky-200/80">
                    10–20 m
                  </span>
                </div>
                <p className="tabular-mono mt-0.5 text-[11px] text-slate-300">
                  {formatSensorSummary(
                    s2Scenes.length,
                    latestS2,
                    sentinelSource?.status,
                    Boolean(health?.reachable),
                  )}
                </p>
              </div>

              <div className="border-t border-atlas-spaceBorder/70 pt-2">
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 font-medium text-white">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        emitReady ? "bg-atlas-spaceGlow" : "bg-slate-400"
                      }`}
                    />
                    NASA EMIT L2A
                  </span>
                  <span className="tabular-mono text-[11px] text-sky-200/80">
                    60 m
                  </span>
                </div>
                <p className="tabular-mono mt-0.5 text-[11px] text-slate-300">
                  {formatSensorSummary(
                    emitScenes.length,
                    latestEmit,
                    emitSource?.status,
                    Boolean(health?.reachable),
                  )}
                </p>
              </div>

              <div className="border-t border-atlas-spaceBorder/70 pt-2">
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 font-medium text-white">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        landsatReady ? "bg-atlas-spaceGlow" : "bg-slate-400"
                      }`}
                    />
                    Landsat 8/9 L2
                  </span>
                  <span className="tabular-mono text-[11px] text-sky-200/80">
                    30 m
                  </span>
                </div>
                <p className="tabular-mono mt-0.5 text-[11px] text-slate-300">
                  {formatSensorSummary(
                    landsatScenes.length,
                    latestLandsat,
                    landsatSource?.status,
                    Boolean(health?.reachable),
                  )}
                </p>
              </div>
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
