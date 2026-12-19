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
import { ApiError } from "@/lib/api/client";
import {
  fetchBackendHealth,
  type HealthCheckResult,
} from "@/lib/api/health";
import { getTileMetadata, postAnalysisSummary } from "@/lib/api/runtime";
import { listScenes } from "@/lib/api/scenes";
import type {
  AcquisitionMode,
  AnalysisSummaryResponse,
  SceneRecord,
  SceneTileMetadataResponse,
  SensorType,
  TileLayerType,
} from "@/lib/api/types";

export type { AcquisitionMode };

export interface RegionOption {
  id: string;
  label: string;
  stateName: string;
  bboxLabel: string;
  bbox: [number, number, number, number];
}

export const REGION_CONTEXT_OPTIONS: RegionOption[] = [
  {
    id: "nagpur-wardha-aoi",
    label: "Nagpur–Wardha Cotton & Citrus Belt",
    stateName: "Maharashtra",
    bboxLabel: "78.75°E–79.05°E, 20.85°N–21.15°N",
    bbox: [78.75, 20.85, 79.05, 21.15],
  },
  {
    id: "ludhiana-aoi",
    label: "Ludhiana Wheat–Rice Cropland",
    stateName: "Punjab",
    bboxLabel: "75.60°E–76.20°E, 30.70°N–31.10°N",
    bbox: [75.6, 30.7, 76.2, 31.1],
  },
  {
    id: "guntur-aoi",
    label: "Guntur Irrigated Delta",
    stateName: "Andhra Pradesh",
    bboxLabel: "80.20°E–80.80°E, 16.10°N–16.60°N",
    bbox: [80.2, 16.1, 80.8, 16.6],
  },
];

export interface PixelCoordinate {
  lon: number;
  lat: number;
}

export interface NoDataNotice {
  sensor: SensorType;
  title: string;
  message: string;
  source: "switch" | "search";
}

interface AtlasContextValue {
  regionId: string;
  setRegionId: (id: string) => void;
  customRegion: RegionOption | null;
  setCustomRegion: (region: RegionOption | null) => void;
  selectedRegion: RegionOption | null;
  selectedSensor: SensorType;
  setSelectedSensor: (sensor: SensorType) => void;
  selectSatellite: (sensor: SensorType) => void;
  noDataNotice: NoDataNotice | null;
  showNoDataNotice: (notice: NoDataNotice) => void;
  dismissNoDataNotice: () => void;
  mode: AcquisitionMode;
  setMode: (mode: AcquisitionMode) => void;
  scenes: SceneRecord[];
  loadingScenes: boolean;
  scenesError: string | null;
  refreshScenes: () => Promise<SceneRecord[]>;
  upsertSceneInList: (scene: SceneRecord) => void;
  selectedSceneId: string | null;
  selectedScene: SceneRecord | null;
  selectScene: (sceneId: string | null) => void;
  selectedDate: string | null;
  activeLayer: TileLayerType;
  setActiveLayer: (layer: TileLayerType) => void;
  selectedPixel: PixelCoordinate | null;
  setSelectedPixel: (pixel: PixelCoordinate | null) => void;
  tileMetadata: SceneTileMetadataResponse | null;
  loadingTileMetadata: boolean;
  tileMetadataError: string | null;
  summary: AnalysisSummaryResponse | null;
  loadingSummary: boolean;
  summaryError: string | null;
  reloadRuntimeSceneData: () => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  health: HealthCheckResult | null;
  checkingHealth: boolean;
  refreshHealth: () => Promise<void>;
  refreshAll: () => Promise<void>;
}

const AtlasContext = createContext<AtlasContextValue | null>(null);

const SIDEBAR_STORAGE_KEY = "spectraearth.sidebarCollapsed";

function formatUtcDate(iso: string): string {
  return iso.slice(0, 10);
}

function pointInsideBbox(
  pt: PixelCoordinate,
  bbox: [number, number, number, number],
): boolean {
  return (
    pt.lon >= bbox[0] &&
    pt.lon <= bbox[2] &&
    pt.lat >= bbox[1] &&
    pt.lat <= bbox[3]
  );
}

export function AtlasProvider({ children }: { children: ReactNode }) {
  const [regionId, setRegionIdState] = useState<string>("");
  const [customRegion, setCustomRegionState] = useState<RegionOption | null>(
    null,
  );
  const [selectedSensor, setSelectedSensorState] =
    useState<SensorType>("sentinel2");
  const [noDataNotice, setNoDataNotice] = useState<NoDataNotice | null>(null);
  const [mode, setMode] = useState<AcquisitionMode>("live");
  const [scenes, setScenes] = useState<SceneRecord[]>([]);
  const [loadingScenes, setLoadingScenes] = useState<boolean>(false);
  const [scenesError, setScenesError] = useState<string | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [activeLayer, setActiveLayer] = useState<TileLayerType>("stress");
  const [selectedPixel, setSelectedPixel] = useState<PixelCoordinate | null>(
    null,
  );
  const [tileMetadata, setTileMetadata] =
    useState<SceneTileMetadataResponse | null>(null);
  const [loadingTileMetadata, setLoadingTileMetadata] =
    useState<boolean>(false);
  const [tileMetadataError, setTileMetadataError] = useState<string | null>(
    null,
  );
  const [summary, setSummary] = useState<AnalysisSummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState<boolean>(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [runtimeNonce, setRuntimeNonce] = useState<number>(0);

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

  const refreshScenes = useCallback(async (): Promise<SceneRecord[]> => {
    setLoadingScenes(true);
    setScenesError(null);
    try {
      const data = await listScenes({ limit: 100 });
      setScenes(data.items);
      return data.items;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to load registered scenes";
      setScenesError(message);
      return [];
    } finally {
      setLoadingScenes(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshHealth(), refreshScenes()]);
  }, [refreshHealth, refreshScenes]);

  useEffect(() => {
    const controller = new AbortController();
    setCheckingHealth(true);
    setLoadingScenes(true);
    setScenesError(null);

    void fetchBackendHealth(controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setHealth(result);
        setCheckingHealth(false);
      }
    });

    void listScenes({ limit: 100 }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setScenes(res.items);
          setLoadingScenes(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          const msg =
            err instanceof Error
              ? err.message
              : "Failed to load registered scenes";
          setScenesError(msg);
          setLoadingScenes(false);
        }
      });

    return () => controller.abort();
  }, []);

  const upsertSceneInList = useCallback((scene: SceneRecord) => {
    setScenes((prev) => {
      const idx = prev.findIndex((item) => item.scene_id === scene.scene_id);
      if (idx === -1) {
        return [scene, ...prev];
      }
      const next = [...prev];
      next[idx] = scene;
      return next;
    });
  }, []);

  const selectedScene = useMemo(
    () => scenes.find((item) => item.scene_id === selectedSceneId) ?? null,
    [scenes, selectedSceneId],
  );

  const selectScene = useCallback(
    (sceneId: string | null) => {
      if (!sceneId) {
        setSelectedSceneId(null);
        setSelectedDate(null);
        setSelectedPixel(null);
        return;
      }

      const nextScene = scenes.find((item) => item.scene_id === sceneId) ?? null;
      const prevScene =
        scenes.find((item) => item.scene_id === selectedSceneId) ?? null;

      setSelectedSceneId(sceneId);
      setSelectedDate(nextScene ? formatUtcDate(nextScene.acquired_at) : null);

      setSelectedPixel((prevPixel) => {
        if (!prevPixel || !nextScene) return null;
        if (prevScene && prevScene.sensor !== nextScene.sensor) {
          return null;
        }
        return pointInsideBbox(prevPixel, nextScene.bbox) ? prevPixel : null;
      });

      if (nextScene) {
        setMode(nextScene.acquisition_mode);
      }
    },
    [scenes, selectedSceneId],
  );

  useEffect(() => {
    if (!selectedSceneId) {
      setTileMetadata(null);
      setTileMetadataError(null);
      setLoadingTileMetadata(false);
      setSummary(null);
      setSummaryError(null);
      setLoadingSummary(false);
      return;
    }

    const controller = new AbortController();
    setLoadingTileMetadata(true);
    setTileMetadataError(null);
    setLoadingSummary(true);
    setSummaryError(null);

    void getTileMetadata(selectedSceneId, controller.signal)
      .then((meta) => {
        if (!controller.signal.aborted) {
          setTileMetadata(meta);
          setLoadingTileMetadata(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setTileMetadata(null);
          const msg =
            err instanceof ApiError && err.errorCode === "SCENE_NOT_PREPARED"
              ? "Scene is registered but not normalized into an analysis cube yet."
              : err instanceof Error
                ? err.message
                : "Tile metadata unavailable";
          setTileMetadataError(msg);
          setLoadingTileMetadata(false);
        }
      });

    void postAnalysisSummary({ scene_id: selectedSceneId }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setSummary(res);
          setLoadingSummary(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setSummary(null);
          const msg =
            err instanceof ApiError && err.errorCode === "SCENE_NOT_PREPARED"
              ? "Prepare cube first to compute agricultural stress area statistics."
              : err instanceof Error
                ? err.message
                : "Summary unavailable";
          setSummaryError(msg);
          setLoadingSummary(false);
        }
      });

    return () => controller.abort();
  }, [selectedSceneId, runtimeNonce]);

  const reloadRuntimeSceneData = useCallback(() => {
    setRuntimeNonce((n) => n + 1);
  }, []);

  const setRegionId = useCallback((id: string) => {
    setRegionIdState(id);
    // Reset incompatible scene/date selection when AOI context changes.
    setSelectedSceneId(null);
    setSelectedDate(null);
    setSelectedPixel(null);
  }, []);

  const setCustomRegion = useCallback((region: RegionOption | null) => {
    setCustomRegionState(region);
    if (region) {
      setRegionIdState(region.id);
    }
  }, []);

  const showNoDataNotice = useCallback((notice: NoDataNotice) => {
    setNoDataNotice(notice);
  }, []);

  const dismissNoDataNotice = useCallback(() => {
    setNoDataNotice(null);
  }, []);

  const setSelectedSensor = useCallback((sensor: SensorType) => {
    setSelectedSensorState(sensor);
  }, []);

  const selectSatellite = useCallback(
    (sensor: SensorType) => {
      setSelectedSensorState(sensor);
      setNoDataNotice(null);

      const matching = scenes.filter((item) => item.sensor === sensor);
      const current = scenes.find((item) => item.scene_id === selectedSceneId);
      if (!current || current.sensor !== sensor) {
        const preparedMatch = matching
          .filter((item) => item.is_prepared)
          .sort((a, b) => b.acquired_at.localeCompare(a.acquired_at))[0];
        setSelectedPixel(null);
        if (preparedMatch) {
          setSelectedSceneId(preparedMatch.scene_id);
          setSelectedDate(preparedMatch.acquired_at.slice(0, 10));
        } else {
          setSelectedSceneId(null);
          setSelectedDate(null);
        }
      }

      if (!loadingScenes && matching.length === 0) {
        const label =
          sensor === "sentinel2"
            ? "Sentinel-2 L2A"
            : sensor === "emit"
              ? "NASA EMIT L2A"
              : "Landsat 8/9 L2";
        setNoDataNotice({
          sensor,
          source: "switch",
          title: `No saved ${label} data yet`,
          message: `You switched to ${label}, but no images for this satellite are saved locally yet. Search online in Data Explorer to download one.`,
        });
      }
    },
    [scenes, selectedSceneId, loadingScenes],
  );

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
    () =>
      customRegion && customRegion.id === regionId
        ? customRegion
        : (REGION_CONTEXT_OPTIONS.find((item) => item.id === regionId) ?? null),
    [customRegion, regionId],
  );

  const value = useMemo<AtlasContextValue>(
    () => ({
      regionId,
      setRegionId,
      customRegion,
      setCustomRegion,
      selectedRegion,
      selectedSensor,
      setSelectedSensor,
      selectSatellite,
      noDataNotice,
      showNoDataNotice,
      dismissNoDataNotice,
      mode,
      setMode,
      scenes,
      loadingScenes,
      scenesError,
      refreshScenes,
      upsertSceneInList,
      selectedSceneId,
      selectedScene,
      selectScene,
      selectedDate,
      activeLayer,
      setActiveLayer,
      selectedPixel,
      setSelectedPixel,
      tileMetadata,
      loadingTileMetadata,
      tileMetadataError,
      summary,
      loadingSummary,
      summaryError,
      reloadRuntimeSceneData,
      sidebarCollapsed,
      toggleSidebar,
      mobileNavOpen,
      setMobileNavOpen,
      health,
      checkingHealth,
      refreshHealth,
      refreshAll,
    }),
    [
      regionId,
      setRegionId,
      customRegion,
      setCustomRegion,
      selectedRegion,
      selectedSensor,
      setSelectedSensor,
      selectSatellite,
      noDataNotice,
      showNoDataNotice,
      dismissNoDataNotice,
      mode,
      scenes,
      loadingScenes,
      scenesError,
      refreshScenes,
      upsertSceneInList,
      selectedSceneId,
      selectedScene,
      selectScene,
      selectedDate,
      activeLayer,
      selectedPixel,
      tileMetadata,
      loadingTileMetadata,
      tileMetadataError,
      summary,
      loadingSummary,
      summaryError,
      reloadRuntimeSceneData,
      sidebarCollapsed,
      toggleSidebar,
      mobileNavOpen,
      health,
      checkingHealth,
      refreshHealth,
      refreshAll,
    ],
  );

  return (
    <AtlasContext.Provider value={value}>{children}</AtlasContext.Provider>
  );
}

export function useAtlas(): AtlasContextValue {
  const ctx = useContext(AtlasContext);
  if (!ctx) {
    throw new Error("useAtlas must be used inside AtlasProvider");
  }
  return ctx;
}
