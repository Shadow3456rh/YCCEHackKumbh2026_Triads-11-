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
  getTileMetadata,
  postAnalysisIntelligence,
  postAnalysisSummary,
} from "@/lib/api/runtime";
import { listScenes } from "@/lib/api/scenes";
import type {
  AnalysisSummaryResponse,
  SceneIntelligenceResponse,
  SceneRecord,
  SceneTileMetadataResponse,
  TileLayerType,
} from "@/lib/api/types";
import type { PixelCoordinate } from "@/lib/state/atlas-context";

export interface NasaAreaBox {
  label: string;
  bbox: [number, number, number, number];
}

interface NasaAtlasContextValue {
  scenes: SceneRecord[];
  loadingScenes: boolean;
  scenesError: string | null;
  refreshScenes: () => Promise<void>;
  selectedSceneId: string | null;
  selectedScene: SceneRecord | null;
  selectScene: (sceneId: string | null) => void;
  activeLayer: TileLayerType;
  setActiveLayer: (layer: TileLayerType) => void;
  area: NasaAreaBox;
  setArea: (area: NasaAreaBox) => void;
  selectedPixel: PixelCoordinate | null;
  setSelectedPixel: (px: PixelCoordinate | null) => void;
  tileMetadata: SceneTileMetadataResponse | null;
  loadingTileMetadata: boolean;
  tileMetadataError: string | null;
  summary: AnalysisSummaryResponse | null;
  loadingSummary: boolean;
  intelligence: SceneIntelligenceResponse | null;
  loadingIntelligence: boolean;
  reloadRuntime: () => void;
}

const DEFAULT_NASA_AREA: NasaAreaBox = {
  label: "India (Central)",
  bbox: [78.6, 20.7, 79.2, 21.3],
};

const STORAGE_SCENE_KEY = "spectraearth_nasa_scene_id";
const STORAGE_AREA_KEY = "spectraearth_nasa_area";

const NasaAtlasContext = createContext<NasaAtlasContextValue | null>(null);

export function NasaAtlasProvider({ children }: { children: ReactNode }) {
  const [scenes, setScenes] = useState<SceneRecord[]>([]);
  const [loadingScenes, setLoadingScenes] = useState<boolean>(true);
  const [scenesError, setScenesError] = useState<string | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [activeLayer, setActiveLayer] = useState<TileLayerType>("stress");
  const [area, setAreaState] = useState<NasaAreaBox>(DEFAULT_NASA_AREA);
  const [selectedPixel, setSelectedPixel] = useState<PixelCoordinate | null>(null);
  const [runtimeTick, setRuntimeTick] = useState<number>(0);

  const [tileMetadata, setTileMetadata] =
    useState<SceneTileMetadataResponse | null>(null);
  const [loadingTileMetadata, setLoadingTileMetadata] = useState<boolean>(false);
  const [tileMetadataError, setTileMetadataError] = useState<string | null>(null);

  const [summary, setSummary] = useState<AnalysisSummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState<boolean>(false);

  const [intelligence, setIntelligence] =
    useState<SceneIntelligenceResponse | null>(null);
  const [loadingIntelligence, setLoadingIntelligence] = useState<boolean>(false);

  // Hydrate isolated NASA state from localStorage
  useEffect(() => {
    try {
      const savedScene = window.localStorage.getItem(STORAGE_SCENE_KEY);
      if (savedScene) setSelectedSceneId(savedScene);
      const savedArea = window.localStorage.getItem(STORAGE_AREA_KEY);
      if (savedArea) {
        const parsed = JSON.parse(savedArea) as NasaAreaBox;
        if (parsed && Array.isArray(parsed.bbox) && parsed.bbox.length === 4) {
          setAreaState(parsed);
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const setArea = useCallback((next: NasaAreaBox) => {
    setAreaState(next);
    try {
      window.localStorage.setItem(STORAGE_AREA_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }, []);

  const selectScene = useCallback((sceneId: string | null) => {
    setSelectedSceneId(sceneId);
    try {
      if (sceneId) {
        window.localStorage.setItem(STORAGE_SCENE_KEY, sceneId);
      } else {
        window.localStorage.removeItem(STORAGE_SCENE_KEY);
      }
    } catch {
      // Ignore
    }
  }, []);

  const refreshScenes = useCallback(async () => {
    setLoadingScenes(true);
    setScenesError(null);
    try {
      const res = await listScenes({ sensor: "emit", limit: 100 });
      setScenes(res.items);
      setSelectedSceneId((prev) => {
        if (prev && res.items.some((s) => s.scene_id === prev)) return prev;
        const firstReady = res.items.find((s) => s.is_prepared);
        return firstReady?.scene_id ?? null;
      });
    } catch (err) {
      setScenesError(
        err instanceof Error
          ? err.message
          : "Could not load NASA EMIT granules.",
      );
    } finally {
      setLoadingScenes(false);
    }
  }, []);

  useEffect(() => {
    void refreshScenes();
  }, [refreshScenes]);

  const selectedScene = useMemo(
    () => scenes.find((s) => s.scene_id === selectedSceneId) ?? null,
    [scenes, selectedSceneId],
  );

  const reloadRuntime = useCallback(() => {
    setRuntimeTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!selectedSceneId || !selectedScene?.is_prepared) {
      setTileMetadata(null);
      setTileMetadataError(null);
      setSummary(null);
      setIntelligence(null);
      setLoadingTileMetadata(false);
      setLoadingSummary(false);
      setLoadingIntelligence(false);
      return;
    }

    const controller = new AbortController();
    setLoadingTileMetadata(true);
    setLoadingSummary(true);
    setLoadingIntelligence(true);
    setTileMetadataError(null);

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
          setTileMetadataError(
            err instanceof Error ? err.message : "NASA EMIT map unavailable.",
          );
          setLoadingTileMetadata(false);
        }
      });

    void postAnalysisSummary(
      { scene_id: selectedSceneId, aoi: null },
      controller.signal,
    )
      .then((sum) => {
        if (!controller.signal.aborted) {
          setSummary(sum);
          setLoadingSummary(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSummary(null);
          setLoadingSummary(false);
        }
      });

    void postAnalysisIntelligence(
      { scene_id: selectedSceneId, aoi: null, max_clusters: 5 },
      controller.signal,
    )
      .then((intel) => {
        if (!controller.signal.aborted) {
          setIntelligence(intel);
          setLoadingIntelligence(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setIntelligence(null);
          setLoadingIntelligence(false);
        }
      });

    return () => controller.abort();
  }, [selectedSceneId, selectedScene?.is_prepared, runtimeTick]);

  const value = useMemo<NasaAtlasContextValue>(
    () => ({
      scenes,
      loadingScenes,
      scenesError,
      refreshScenes,
      selectedSceneId,
      selectedScene,
      selectScene,
      activeLayer,
      setActiveLayer,
      area,
      setArea,
      selectedPixel,
      setSelectedPixel,
      tileMetadata,
      loadingTileMetadata,
      tileMetadataError,
      summary,
      loadingSummary,
      intelligence,
      loadingIntelligence,
      reloadRuntime,
    }),
    [
      scenes,
      loadingScenes,
      scenesError,
      refreshScenes,
      selectedSceneId,
      selectedScene,
      selectScene,
      activeLayer,
      area,
      setArea,
      selectedPixel,
      tileMetadata,
      loadingTileMetadata,
      tileMetadataError,
      summary,
      loadingSummary,
      intelligence,
      loadingIntelligence,
      reloadRuntime,
    ],
  );

  return (
    <NasaAtlasContext.Provider value={value}>
      {children}
    </NasaAtlasContext.Provider>
  );
}

export function useNasaAtlas(): NasaAtlasContextValue {
  const ctx = useContext(NasaAtlasContext);
  if (!ctx) {
    throw new Error("useNasaAtlas must be used inside NasaAtlasProvider");
  }
  return ctx;
}
