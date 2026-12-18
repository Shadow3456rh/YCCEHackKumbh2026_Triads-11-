"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  fetchBackendHealth,
  type HealthCheckResult,
} from "@/lib/api/health";

export type AcquisitionMode = "live" | "local";

export interface RegionOption {
  id: string;
  label: string;
  stateName: string;
  bboxLabel: string;
}

export const REGION_CONTEXT_OPTIONS: RegionOption[] = [
  {
    id: "nagpur-wardha-aoi",
    label: "Nagpur–Wardha Cotton & Citrus Belt",
    stateName: "Maharashtra",
    bboxLabel: "78.4°E–79.2°E, 20.6°N–21.3°N",
  },
  {
    id: "ludhiana-aoi",
    label: "Ludhiana Wheat–Rice Cropland",
    stateName: "Punjab",
    bboxLabel: "75.6°E–76.2°E, 30.7°N–31.1°N",
  },
  {
    id: "guntur-aoi",
    label: "Guntur Irrigated Delta",
    stateName: "Andhra Pradesh",
    bboxLabel: "80.2°E–80.8°E, 16.1°N–16.6°N",
  },
];

interface AtlasContextValue {
  regionId: string;
  setRegionId: (id: string) => void;
  selectedRegion: RegionOption | null;
  mode: AcquisitionMode;
  setMode: (mode: AcquisitionMode) => void;
  selectedSceneId: string | null;
  selectedDate: string | null;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  health: HealthCheckResult | null;
  checkingHealth: boolean;
  refreshHealth: () => Promise<void>;
}

const AtlasContext = createContext<AtlasContextValue | null>(null);

const SIDEBAR_STORAGE_KEY = "spectraearth.sidebarCollapsed";

export function AtlasProvider({ children }: { children: ReactNode }) {
  const [regionId, setRegionIdState] = useState<string>("");
  const [mode, setMode] = useState<AcquisitionMode>("live");
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [health, setHealth] = useState<HealthCheckResult | null>(null);
  const [checkingHealth, setCheckingHealth] = useState<boolean>(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === "true") {
        setSidebarCollapsed(true);
      }
    } catch {
      // Ignore storage access failures in restricted contexts.
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    const result = await fetchBackendHealth();
    setHealth(result);
    setCheckingHealth(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setCheckingHealth(true);
    void fetchBackendHealth(controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setHealth(result);
        setCheckingHealth(false);
      }
    });
    return () => controller.abort();
  }, []);

  const setRegionId = useCallback((id: string) => {
    setRegionIdState(id);
    // Reset incompatible scene/date selection when AOI context changes.
    setSelectedSceneId(null);
    setSelectedDate(null);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage access failures.
      }
      return next;
    });
  }, []);

  const selectedRegion = useMemo(
    () => REGION_CONTEXT_OPTIONS.find((item) => item.id === regionId) ?? null,
    [regionId],
  );

  const value = useMemo<AtlasContextValue>(
    () => ({
      regionId,
      setRegionId,
      selectedRegion,
      mode,
      setMode,
      selectedSceneId,
      selectedDate,
      sidebarCollapsed,
      toggleSidebar,
      mobileNavOpen,
      setMobileNavOpen,
      health,
      checkingHealth,
      refreshHealth,
    }),
    [
      regionId,
      setRegionId,
      selectedRegion,
      mode,
      selectedSceneId,
      selectedDate,
      sidebarCollapsed,
      toggleSidebar,
      mobileNavOpen,
      health,
      checkingHealth,
      refreshHealth,
    ],
  );

  return <AtlasContext.Provider value={value}>{children}</AtlasContext.Provider>;
}

export function useAtlas(): AtlasContextValue {
  const ctx = useContext(AtlasContext);
  if (!ctx) {
    throw new Error("useAtlas must be used inside AtlasProvider");
  }
  return ctx;
}
