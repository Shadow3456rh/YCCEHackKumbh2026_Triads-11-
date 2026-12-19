"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cloud,
  Crosshair,
  Download,
  GitCompareArrows,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  PassCompareModal,
  type ComparedPassData,
} from "@/components/feedback/PassCompareModal";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { WeatherIntelligenceCard } from "@/components/feedback/WeatherIntelligenceCard";
import { MapCompareView } from "@/components/maps/MapCompareView";
import { MapLegend } from "@/components/maps/MapLegend";
import type {
  ComparePassFact,
  CompareSummaryResponse,
} from "@/app/api/ai/compare/route";
import { generateDistrictReport, type DateToDateDelta } from "@/lib/api/reports";
import {
  fetchWeatherContext,
  type WeatherContextResponse,
} from "@/lib/api/weather";
import {
  getTileMetadata,
  postAnalysisIntelligence,
  postAnalysisSummary,
  postCompareMl,
} from "@/lib/api/runtime";
import {
  getJobStatus,
  prepareScene,
  searchScenes,
  startFetchJob,
  triggerRefresh,
} from "@/lib/api/scenes";
import type {
  CompareMlResponse,
  JobStatus,
  ProviderSearchStatus,
  SceneRecord,
} from "@/lib/api/types";
import {
  formatProviderStatusPlain,
  formatSensorName,
  TILE_LAYERS,
} from "@/lib/formatters";
import { formatCoordinates } from "@/lib/geo/location";
import { useAtlas } from "@/lib/state/atlas-context";

type ExplorerStep = "area" | "search";

const SATELLITE_GUIDANCE = {
  sentinel2: "10–20 m field detail with early leaf-stress detection.",
  emit: "60 m deep spectral scan with 285 light bands.",
  landsat: "30 m surface view with thermal band & cloud-gap fill.",
} as const;

function cloudIntensityLabel(pct: number): string {
  if (pct <= 10) return "Clear sky only";
  if (pct <= 25) return "Light clouds";
  if (pct <= 50) return "Balanced mix";
  if (pct <= 75) return "Moderate clouds";
  return "Include cloudy passes";
}

function makeBoxAroundPoint(
  lon: number,
  lat: number,
  halfDeg = 0.08,
): [number, number, number, number] {
  const clampLon = (v: number) => Math.max(-180, Math.min(180, v));
  const clampLat = (v: number) => Math.max(-85, Math.min(85, v));
  return [
    Number(clampLon(lon - halfDeg).toFixed(4)),
    Number(clampLat(lat - halfDeg).toFixed(4)),
    Number(clampLon(lon + halfDeg).toFixed(4)),
    Number(clampLat(lat + halfDeg).toFixed(4)),
  ];
}

function intersectBboxes(
  boxes: Array<[number, number, number, number]>,
  minSpanDeg = 0.001,
): [number, number, number, number] | null {
  if (boxes.length === 0) return null;
  let minLon = -Infinity;
  let minLat = -Infinity;
  let maxLon = Infinity;
  let maxLat = Infinity;
  for (const [b0, b1, b2, b3] of boxes) {
    minLon = Math.max(minLon, b0);
    minLat = Math.max(minLat, b1);
    maxLon = Math.min(maxLon, b2);
    maxLat = Math.min(maxLat, b3);
  }
  if (maxLon - minLon < minSpanDeg || maxLat - minLat < minSpanDeg) {
    return null;
  }
  return [
    Number(minLon.toFixed(6)),
    Number(minLat.toFixed(6)),
    Number(maxLon.toFixed(6)),
    Number(maxLat.toFixed(6)),
  ];
}

function bboxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return intersectBboxes([a, b]) !== null;
}

void bboxesOverlap;

function cloudBadge(cloudPct: number | null): { text: string; tone: string } {
  if (cloudPct === null || !Number.isFinite(cloudPct)) {
    return { text: "Cloud info unavailable", tone: "bg-atlas-bg text-atlas-muted" };
  }
  if (cloudPct <= 10) {
    return {
      text: `Clear · ${cloudPct.toFixed(0)}% clouds`,
      tone: "bg-atlas-skySoft text-atlas-primary",
    };
  }
  if (cloudPct <= 30) {
    return {
      text: `Light clouds · ${cloudPct.toFixed(0)}%`,
      tone: "bg-atlas-skyTint text-atlas-text",
    };
  }
  return {
    text: `Cloud masked · ${cloudPct.toFixed(0)}%`,
    tone: "bg-atlas-bg text-atlas-muted",
  };
}

export function DataExplorerView() {
  const router = useRouter();
  const {
    selectedRegion,
    setCustomRegion,
    selectedSensor,
    showNoDataNotice,
    scenes,
    refreshScenes,
    selectedSceneId,
    selectedScene,
    selectScene,
    activeLayer,
    setActiveLayer,
    selectedPixel,
    setSelectedPixel,
    tileMetadata,
    loadingTileMetadata,
    tileMetadataError,
    reloadRuntimeSceneData,
  } = useAtlas();

  const [step, setStep] = useState<ExplorerStep>("area");

  const defaultBbox = selectedRegion?.bbox ?? [78.75, 20.85, 79.05, 21.15];
  const [minLon, setMinLon] = useState<string>(defaultBbox[0].toFixed(4));
  const [minLat, setMinLat] = useState<string>(defaultBbox[1].toFixed(4));
  const [maxLon, setMaxLon] = useState<string>(defaultBbox[2].toFixed(4));
  const [maxLat, setMaxLat] = useState<string>(defaultBbox[3].toFixed(4));
  const [areaLabel, setAreaLabel] = useState<string>(
    selectedRegion?.label ?? "Plotted Map Area",
  );

  // Quick point plot inputs for effortless coordinate entry
  const [pinLat, setPinLat] = useState<string>(
    ((defaultBbox[1] + defaultBbox[3]) / 2).toFixed(4),
  );
  const [pinLon, setPinLon] = useState<string>(
    ((defaultBbox[0] + defaultBbox[2]) / 2).toFixed(4),
  );
  const [pinError, setPinError] = useState<string | null>(null);
  const [hasPlottedArea, setHasPlottedArea] = useState<boolean>(
    Boolean(selectedRegion),
  );

  // Search parameters (Step 2)
  const [startDate, setStartDate] = useState<string>("2025-11-01");
  const [endDate, setEndDate] = useState<string>("2026-12-31");
  const [maxCloud, setMaxCloud] = useState<string>("40");

  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [fetchingItemId, setFetchingItemId] = useState<string | null>(null);
  const [discoveredItems, setDiscoveredItems] = useState<SceneRecord[]>([]);
  const [providerStatuses, setProviderStatuses] = useState<
    ProviderSearchStatus[]
  >([]);
  const [activeJob, setActiveJob] = useState<JobStatus | null>(null);
  const [drawAoiMode, setDrawAoiMode] = useState<boolean>(false);

  // 2-to-4 Satellite Pass Comparison Slots
  const [compareSlots, setCompareSlots] = useState<Array<SceneRecord | null>>([
    null,
    null,
  ]);
  const [comparing, setComparing] = useState<boolean>(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [compareModalOpen, setCompareModalOpen] = useState<boolean>(false);
  const [comparedPasses, setComparedPasses] = useState<ComparedPassData[]>([]);
  const [compareDelta, setCompareDelta] = useState<DateToDateDelta | null>(null);
  const [compareBbox, setCompareBbox] = useState<
    [number, number, number, number] | null
  >(null);
  const [compareDifferentRegions, setCompareDifferentRegions] =
    useState<boolean>(false);
  const [compareAi, setCompareAi] = useState<CompareSummaryResponse | null>(null);
  const [loadingCompareAi, setLoadingCompareAi] = useState<boolean>(false);
  const [compareMl, setCompareMl] = useState<CompareMlResponse | null>(null);
  const [loadingCompareMl, setLoadingCompareMl] = useState<boolean>(false);

  // Clear stale search results & comparison slots whenever centralized satellite changes
  useEffect(() => {
    setDiscoveredItems([]);
    setProviderStatuses([]);
    setSearchError(null);
    setActiveJob(null);
    setCompareSlots([null, null]);
    setCompareError(null);
    setComparedPasses([]);
    setCompareMl(null);
  }, [selectedSensor]);

  const applyBbox = useCallback(
    (bbox: [number, number, number, number], label = "Selected Map Area") => {
      setMinLon(bbox[0].toFixed(4));
      setMinLat(bbox[1].toFixed(4));
      setMaxLon(bbox[2].toFixed(4));
      setMaxLat(bbox[3].toFixed(4));
      setPinLon(((bbox[0] + bbox[2]) / 2).toFixed(4));
      setPinLat(((bbox[1] + bbox[3]) / 2).toFixed(4));
      setAreaLabel(label);
      setHasPlottedArea(true);
      setPinError(null);
      setCustomRegion({
        id: "custom-location-aoi",
        label,
        stateName: "",
        bboxLabel: `${formatCoordinates(bbox[0], bbox[1], 2)} – ${formatCoordinates(bbox[2], bbox[3], 2)}`,
        bbox,
      });
    },
    [setCustomRegion],
  );

  const parsedBbox: [number, number, number, number] | null = (() => {
    const nums = [minLon, minLat, maxLon, maxLat].map((v) => Number(v));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    if (nums[0] >= nums[2] || nums[1] >= nums[3]) return null;
    return [nums[0], nums[1], nums[2], nums[3]];
  })();

  const handlePlotPoint = (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(pinLat);
    const lon = Number(pinLon);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -85 ||
      lat > 85 ||
      lon < -180 ||
      lon > 180
    ) {
      setPinError("Enter valid Latitude (−85 to 85) and Longitude (−180 to 180).");
      return;
    }
    const bbox = makeBoxAroundPoint(lon, lat);
    applyBbox(bbox, `${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E`);
    setSelectedPixel({ lon, lat });
  };

  const handleMapClickPlot = useCallback(
    (lon: number, lat: number) => {
      if (step === "area") {
        const bbox = makeBoxAroundPoint(lon, lat);
        applyBbox(bbox, `${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E`);
      }
      setSelectedPixel({ lon, lat });
    },
    [step, applyBbox, setSelectedPixel],
  );

  const [weatherData, setWeatherData] = useState<WeatherContextResponse | null>(null);
  const [loadingWeather, setLoadingWeather] = useState<boolean>(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  const weatherLat = parsedBbox ? (parsedBbox[1] + parsedBbox[3]) / 2 : null;
  const weatherLon = parsedBbox ? (parsedBbox[0] + parsedBbox[2]) / 2 : null;
  const weatherDate = selectedScene?.acquired_at?.slice(0, 10) ?? null;

  useEffect(() => {
    if (weatherLat === null || weatherLon === null) {
      setWeatherData(null);
      setWeatherError(null);
      setLoadingWeather(false);
      return;
    }
    const controller = new AbortController();
    setLoadingWeather(true);
    setWeatherError(null);
    void fetchWeatherContext(
      {
        lat: weatherLat,
        lon: weatherLon,
        date: weatherDate,
        days: 30,
        sceneId: selectedSceneId,
      },
      controller.signal,
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setWeatherData(res);
          setLoadingWeather(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setWeatherData(null);
          setWeatherError(
            err instanceof Error ? err.message : "Could not load weather history.",
          );
          setLoadingWeather(false);
        }
      });
    return () => controller.abort();
  }, [weatherLat, weatherLon, weatherDate, selectedSceneId]);

  const handleToggleDrawAoi = () => {
    setDrawAoiMode((prev) => {
      const next = !prev;
      if (next) selectScene(null);
      return next;
    });
  };

  const runSearch = async (bbox: [number, number, number, number]) => {
    setSearching(true);
    setSearchError(null);
    try {
      const cloudVal = maxCloud.trim() ? Number(maxCloud) : null;
      const result = await searchScenes({
        sensor: selectedSensor,
        aoi: { bbox },
        start_date: startDate,
        end_date: endDate,
        max_cloud_cover:
          cloudVal !== null && Number.isFinite(cloudVal) ? cloudVal : null,
        limit: 20,
      });
      setDiscoveredItems(result.items);
      setProviderStatuses(result.provider_statuses);

      if (result.items.length === 0) {
        const statusMsg = result.provider_statuses[0]?.message;
        showNoDataNotice({
          sensor: selectedSensor,
          source: "search",
          title: `No ${formatSensorName(selectedSensor)} images found`,
          message:
            statusMsg ||
            "No satellite passes matched this area, date range, and cloud limit. Try widening the dates or raising Max Clouds %.",
        });
      }
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "Live satellite search failed.",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedBbox) {
      setSearchError("Go back to Step 1 and plot a valid map area first.");
      return;
    }
    await runSearch(parsedBbox);
  };

  const handleRefreshCatalog = async () => {
    if (!parsedBbox) {
      setSearchError("Go back to Step 1 and plot a valid map area first.");
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const cloudVal = maxCloud.trim() ? Number(maxCloud) : null;
      const job = await triggerRefresh({
        sensor: selectedSensor,
        aoi: { bbox: parsedBbox },
        start_date: startDate,
        end_date: endDate,
        max_cloud_cover:
          cloudVal !== null && Number.isFinite(cloudVal) ? cloudVal : null,
        limit: 20,
        run_async: false,
      });
      setActiveJob(job);
      await refreshScenes();
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "Could not check for updates.",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleFetchAndOpen = async (item: SceneRecord, openMicroscope: boolean) => {
    if (!parsedBbox) return;
    setFetchingItemId(item.source_item_id);
    setSearchError(null);
    try {
      let job = await startFetchJob({
        sensor: item.sensor,
        source_item_id: item.source_item_id,
        aoi: { bbox: parsedBbox },
        collection_id: item.collection_id,
      });
      setActiveJob(job);

      // Fast polling for snappy parallel band download feedback
      for (let attempt = 0; attempt < 220; attempt++) {
        if (
          job.state === "ready" ||
          job.state === "error" ||
          job.state === "no-new-data"
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, attempt < 16 ? 450 : 900));
        job = await getJobStatus(job.job_id);
        setActiveJob(job);
      }

      if (job.state === "error") {
        setSearchError(job.message || "Download failed.");
        return;
      }

      if (job.state === "ready" && job.scene_id) {
        setActiveJob({
          ...job,
          state: "running",
          progress_if_known: 0.96,
          message: "Building map layers & cloud mask…",
        });
        await prepareScene(job.scene_id, {});
        await refreshScenes();
        selectScene(job.scene_id);
        reloadRuntimeSceneData();
        setActiveJob({
          ...job,
          state: "ready",
          progress_if_known: 1.0,
          message: "Image ready with cloud masking!",
        });
        const hasSelectedCoord = Boolean(selectedPixel) || hasPlottedArea;
        if (hasSelectedCoord && !selectedPixel && parsedBbox) {
          setSelectedPixel({
            lon: Number(((parsedBbox[0] + parsedBbox[2]) / 2).toFixed(5)),
            lat: Number(((parsedBbox[1] + parsedBbox[3]) / 2).toFixed(5)),
          });
        }
        if (openMicroscope || hasSelectedCoord) {
          router.push("/microscope");
        }
      }
    } catch (err) {
      setSearchError(
        err instanceof Error
          ? err.message
          : "Could not download and prepare image.",
      );
    } finally {
      setFetchingItemId(null);
    }
  };

  const allPreparedForSensor = scenes.filter(
    (s) => s.sensor === selectedSensor && s.is_prepared,
  );
  // Allow choosing any prepared pass so both same-region and different-region comparisons work.
  const readyScenesForSensor = allPreparedForSensor;
  const filledCompareCount = compareSlots.filter(Boolean).length;

  const isInCompareSlots = (sceneId: string) =>
    compareSlots.some((s) => s?.scene_id === sceneId);

  const handleToggleCompareItem = (item: SceneRecord) => {
    setCompareError(null);
    setCompareSlots((prev) => {
      const existingIdx = prev.findIndex((s) => s?.scene_id === item.scene_id);
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = null;
        return next;
      }
      const emptyIdx = prev.findIndex((s) => s === null);
      if (emptyIdx >= 0) {
        const next = [...prev];
        next[emptyIdx] = item;
        return next;
      }
      if (prev.length < 4) {
        return [...prev, item];
      }
      const next = [...prev];
      next[next.length - 1] = item;
      return next;
    });
  };

  const handleAddCompareSlot = () => {
    setCompareSlots((prev) => (prev.length < 4 ? [...prev, null] : prev));
  };

  const handleRemoveCompareSlot = (index: number) => {
    setCompareSlots((prev) => {
      if (prev.length <= 2) {
        const next = [...prev];
        next[index] = null;
        return next;
      }
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const handleAssignSlotScene = (index: number, sceneId: string) => {
    setCompareError(null);
    if (!sceneId) {
      setCompareSlots((prev) => {
        const next = [...prev];
        next[index] = null;
        return next;
      });
      return;
    }
    const found =
      allPreparedForSensor.find((s) => s.scene_id === sceneId) ??
      discoveredItems.find((s) => s.scene_id === sceneId) ??
      null;
    if (!found) return;
    setCompareSlots((prev) => {
      const next = [...prev];
      next[index] = found;
      return next;
    });
  };

  const ensureScenePreparedForCompare = async (
    item: SceneRecord,
  ): Promise<SceneRecord> => {
    const existingPrepared = scenes.find(
      (s) => s.scene_id === item.scene_id && s.is_prepared,
    );
    if (existingPrepared) return existingPrepared;
    if (item.is_prepared) return item;
    if (!parsedBbox) {
      throw new Error("Plot a map area first before comparing online passes.");
    }

    let job = await startFetchJob({
      sensor: item.sensor,
      source_item_id: item.source_item_id,
      aoi: { bbox: parsedBbox },
      collection_id: item.collection_id,
    });
    setActiveJob(job);

    for (let attempt = 0; attempt < 220; attempt++) {
      if (
        job.state === "ready" ||
        job.state === "error" ||
        job.state === "no-new-data"
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, attempt < 16 ? 450 : 900));
      job = await getJobStatus(job.job_id);
      setActiveJob(job);
    }
    if (job.state === "error" || !job.scene_id) {
      throw new Error(job.message || `Could not download ${item.acquired_at.slice(0, 10)}.`);
    }

    setActiveJob({
      ...job,
      state: "running",
      progress_if_known: 0.96,
      message: `Preparing ${item.acquired_at.slice(0, 10)} crop heatmap…`,
    });
    await prepareScene(job.scene_id, {});
    return { ...item, scene_id: job.scene_id, is_prepared: true };
  };

  const handleRunPassComparison = async () => {
    const selected = compareSlots.filter((s): s is SceneRecord => s !== null);
    if (selected.length < 2) {
      setCompareError("Add at least 2 satellite passes to compare.");
      return;
    }

    // Deduplicate by scene_id
    const unique: SceneRecord[] = [];
    for (const item of selected) {
      if (!unique.some((u) => u.scene_id === item.scene_id)) {
        unique.push(item);
      }
    }
    if (unique.length < 2) {
      setCompareError("Pick 2 different satellite dates to compare.");
      return;
    }

    setComparing(true);
    setCompareError(null);
    setCompareAi(null);
    setCompareDelta(null);

    try {
      const preparedList: SceneRecord[] = [];
      for (const item of unique) {
        const ready = await ensureScenePreparedForCompare(item);
        preparedList.push(ready);
      }
      await refreshScenes();

      // Fetch actual normalized cube bounds for every selected pass FIRST.
      // If they share overlap, lock onto the exact shared region.
      // If they cover different drawn regions, compare each region honestly side-by-side.
      const metas = await Promise.all(
        preparedList.map((scene) => getTileMetadata(scene.scene_id)),
      );
      const cubeBoxes = metas.map((m) => m.bbox_wgs84);

      const sharedWithPlotted = parsedBbox
        ? intersectBboxes([parsedBbox, ...cubeBoxes])
        : null;
      const sharedBbox = sharedWithPlotted ?? intersectBboxes(cubeBoxes);
      const isDifferentRegions = sharedBbox === null;

      const results: ComparedPassData[] = await Promise.all(
        preparedList.map(async (scene, idx) => {
          const perPassAoi = sharedBbox ? { bbox: sharedBbox } : null;
          const [summary, intelligence] = await Promise.all([
            postAnalysisSummary({ scene_id: scene.scene_id, aoi: perPassAoi }),
            postAnalysisIntelligence({
              scene_id: scene.scene_id,
              aoi: perPassAoi,
              max_clusters: 4,
            }).catch(() => null),
          ]);
          return { scene, summary, intelligence, tileMetadata: metas[idx] };
        }),
      );

      results.sort((a, b) =>
        a.scene.acquired_at.localeCompare(b.scene.acquired_at),
      );
      setComparedPasses(results);

      // Compute exact co-registered temporal delta ONLY when passes share the same region
      let delta: DateToDateDelta | null = null;
      if (!isDifferentRegions && sharedBbox) {
        try {
          const first = results[0].scene;
          const last = results[results.length - 1].scene;
          if (first.sensor === last.sensor && first.scene_id !== last.scene_id) {
            const rep = await generateDistrictReport({
              scene_id: last.scene_id,
              comparison_scene_id: first.scene_id,
              aoi: { bbox: sharedBbox },
              scope_type: "user_aoi",
              scope_name: areaLabel || "Compared Area",
              top_k_zones: 3,
              use_llm_wording: false,
            });
            delta = rep.temporal_delta ?? null;
          }
        } catch {
          delta = null;
        }
      }
      setCompareDelta(delta);
      setCompareBbox(sharedBbox);
      setCompareDifferentRegions(isDifferentRegions);
      setActiveJob(null);
      setCompareModalOpen(true);

      // Compute real pure-NumPy ensemble ML comparison score asynchronously
      setCompareMl(null);
      setLoadingCompareMl(true);
      void postCompareMl({
        scene_ids: results.map((r) => r.scene.scene_id),
        aoi: isDifferentRegions || !sharedBbox ? null : { bbox: sharedBbox },
        different_regions: isDifferentRegions,
      })
        .then((mlRes) => setCompareMl(mlRes))
        .catch(() => setCompareMl(null))
        .finally(() => setLoadingCompareMl(false));

      // Fetch simple plain-English AI summary asynchronously while modal is open
      setLoadingCompareAi(true);
      const passFacts: ComparePassFact[] = results.map((r) => {
        const pxHa = (r.summary.analysis_resolution_m ** 2) / 10000;
        const hCnt = r.summary.severity_counts.healthy ?? 0;
        const miCnt = r.summary.severity_counts.mild ?? r.summary.severity_counts.mild_stress ?? 0;
        const moCnt = r.summary.severity_counts.moderate ?? r.summary.severity_counts.moderate_stress ?? 0;
        const svCnt = r.summary.severity_counts.severe ?? r.summary.severity_counts.severe_stress ?? 0;
        const cropHa = Math.max(0.1, r.summary.analyzed_area_ha);
        return {
          scene_id: r.scene.scene_id,
          sensor: r.scene.sensor,
          acquired_at: r.scene.acquired_at,
          analyzed_crop_ha: r.summary.analyzed_area_ha,
          healthy_ha: Number((hCnt * pxHa).toFixed(1)),
          mild_ha: Number((miCnt * pxHa).toFixed(1)),
          moderate_ha: Number((moCnt * pxHa).toFixed(1)),
          severe_ha: Number((svCnt * pxHa).toFixed(1)),
          stressed_pct: Number(((r.summary.potential_stress_area_ha / cropHa) * 100).toFixed(1)),
          clear_sky_pct: r.intelligence?.cloud_mask.clear_sky_pct ?? r.summary.usable_coverage_pct,
          cloud_masked_pct: r.intelligence?.cloud_mask.cloud_masked_pct ?? 0,
          mean_ml_risk: r.intelligence?.mean_ml_risk_0_100 ?? null,
          top_driver: r.intelligence?.feature_weights[0]?.label ?? null,
        };
      });

      void fetch("/api/ai/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passes: passFacts,
          different_regions: isDifferentRegions,
          delta_ndvi: delta?.mean_delta_ndvi ?? null,
          delta_stress_pts: delta?.mean_delta_severity_0_100 ?? null,
          days_between: delta?.days_between ?? null,
        }),
      })
        .then(async (res) => {
          if (res.ok) {
            setCompareAi((await res.json()) as CompareSummaryResponse);
          }
        })
        .catch(() => {})
        .finally(() => setLoadingCompareAi(false));
    } catch (err) {
      setCompareError(
        err instanceof Error ? err.message : "Could not compare satellite passes.",
      );
    } finally {
      setComparing(false);
    }
  };

  return (
    <div key={selectedSensor} className="atlas-enter space-y-4">
      {/* Compact Two-Step Progress Header */}
      <section
        aria-label="Data explorer steps"
        className="atlas-card flex flex-wrap items-center justify-between gap-3 bg-[linear-gradient(135deg,#FFFFFF_0%,#F2F7FF_100%)] px-4 py-3"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setStep("area")}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-semibold transition-all duration-200 ${
              step === "area"
                ? "bg-atlas-primary text-white shadow-sm"
                : "bg-atlas-skySoft text-atlas-primary hover:bg-atlas-skySoft/80"
            }`}
          >
            <span className="tabular-mono">1</span>
            <span>Plot Area on Map</span>
          </button>

          <ArrowRight className="h-3.5 w-3.5 text-atlas-muted" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setStep("search")}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-semibold transition-all duration-200 ${
              step === "search"
                ? "bg-atlas-primary text-white shadow-sm"
                : "bg-atlas-skySoft text-atlas-primary hover:bg-atlas-skySoft/80"
            }`}
          >
            <span className="tabular-mono">2</span>
            <span>Find &amp; Open Image</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-atlas-skySoft px-3 py-1 font-medium text-atlas-primary">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            <span>
              {formatSensorName(selectedSensor)} · {SATELLITE_GUIDANCE[selectedSensor]}
            </span>
          </span>
        </div>
      </section>

      {step === "area" ? (
        /* STEP 1: Full-width Interactive Map + Ultra-Easy Coordinate Plotting */
        <section
          aria-label="Step 1 plot map area"
          className="atlas-card atlas-enter space-y-3 p-4"
        >
          <form
            onSubmit={handlePlotPoint}
            className="atlas-soft-panel flex flex-wrap items-end justify-between gap-3 p-3 text-xs"
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="w-32 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">
                  Latitude
                </span>
                <input
                  type="text"
                  aria-label="Center latitude"
                  value={pinLat}
                  onChange={(e) => setPinLat(e.target.value)}
                  placeholder="21.00"
                  className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3 text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                />
              </label>

              <label className="w-32 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">
                  Longitude
                </span>
                <input
                  type="text"
                  aria-label="Center longitude"
                  value={pinLon}
                  onChange={(e) => setPinLon(e.target.value)}
                  placeholder="78.90"
                  className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3 text-atlas-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary"
                />
              </label>

              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-atlas-border bg-white px-3.5 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary"
              >
                <Crosshair className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
                <span>Plot Area</span>
              </button>

              <button
                type="button"
                onClick={handleToggleDrawAoi}
                className={`h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                  drawAoiMode
                    ? "border-atlas-primary bg-atlas-primary text-white"
                    : "border-atlas-border bg-white text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
                }`}
              >
                {drawAoiMode ? "Stop Drawing" : "Draw Box"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {hasPlottedArea && parsedBbox && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-medium text-atlas-text shadow-sm">
                  <MapPin className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
                  <span className="max-w-[200px] truncate">{areaLabel}</span>
                </span>
              )}

              <button
                type="button"
                onClick={() => setStep("search")}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-atlas-primary px-5 text-xs font-semibold text-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:bg-atlas-primary/90"
              >
                <span>Next: Find Image</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </form>

          {pinError && (
            <p className="px-2 text-xs text-atlas-muted">{pinError}</p>
          )}

          <MapCompareView
            sceneId={selectedSceneId}
            tileMetadata={tileMetadata}
            compareLayer={activeLayer}
            loadingOverlay={loadingTileMetadata}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={parsedBbox}
            selectedPixel={selectedPixel}
            onPixelClick={handleMapClickPlot}
            drawAoiMode={drawAoiMode}
            onToggleDrawAoi={handleToggleDrawAoi}
            onAoiDrawn={(bbox) => {
              setDrawAoiMode(false);
              applyBbox(bbox, "Custom Drawn Box");
            }}
            onLocationSelect={(loc) => {
              applyBbox(loc.bbox, loc.label);
            }}
          />

          <p className="px-1 text-center text-xs text-atlas-muted">
            Click anywhere on the map to drop an area box automatically, search a village/city above, or click <strong>Draw Box</strong> to pick exact corners.
          </p>
        </section>
      ) : (
        /* STEP 2: Clean, Straightforward Online Search + Fast Parallel Download */
        <div className="atlas-enter grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Left: Search Form & Online Images (Saved list removed for clarity) */}
          <section
            aria-label="Search parameters and satellite images"
            className="atlas-card space-y-4 p-5 xl:col-span-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-heading text-base font-semibold text-atlas-text">
                  Find {formatSensorName(selectedSensor)} Image
                </h2>
                <p className="tabular-mono text-[11px] text-atlas-muted">
                  {parsedBbox
                    ? `${minLon}, ${minLat} → ${maxLon}, ${maxLat}`
                    : "No area plotted"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep("area")}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-atlas-border bg-atlas-skyTint px-3 text-xs font-medium text-atlas-primary transition-colors hover:bg-atlas-skySoft"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Change Area</span>
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSearch(e)}
              className="atlas-soft-panel space-y-3 p-3.5 text-xs"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="pl-1 text-[11px] font-medium text-atlas-muted">
                    From Date
                  </span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="tabular-mono w-full rounded-full border border-atlas-border bg-white px-3 py-1.5 text-atlas-text"
                  />
                </label>
                <label className="space-y-1">
                  <span className="pl-1 text-[11px] font-medium text-atlas-muted">
                    To Date
                  </span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="tabular-mono w-full rounded-full border border-atlas-border bg-white px-3 py-1.5 text-atlas-text"
                  />
                </label>
              </div>

              {(() => {
                const cloudNum = Math.max(
                  0,
                  Math.min(100, Number(maxCloud) || 0),
                );
                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-atlas-muted">
                        <Cloud className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
                        <span>Cloud Intensity</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[11px]">
                        <span className="font-medium text-atlas-text">
                          {cloudIntensityLabel(cloudNum)}
                        </span>
                        <span className="tabular-mono rounded-full bg-white px-2 py-0.5 font-semibold text-atlas-primary shadow-sm">
                          ≤ {cloudNum}%
                        </span>
                      </span>
                    </div>

                    <div className="relative flex items-center px-1">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        aria-label="Maximum cloud intensity percentage"
                        value={cloudNum}
                        onChange={(e) => setMaxCloud(e.target.value)}
                        className="cloud-intensity-slider w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary/50"
                        style={{
                          background: `linear-gradient(to right, #2457D6 0%, #38BDF8 ${cloudNum}%, #DCE3EB ${cloudNum}%, #DCE3EB 100%)`,
                        }}
                      />
                    </div>

                    <div className="flex items-center justify-between px-1 text-[10px] text-atlas-muted">
                      <span>0% Clear</span>
                      <span>50% Mixed</span>
                      <span>100% All</span>
                    </div>
                  </div>
                );
              })()}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-atlas-primary px-5 text-xs font-semibold text-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:bg-atlas-primary/90 disabled:opacity-60"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{searching ? "Searching…" : "Search Online"}</span>
                </button>
                <button
                  type="button"
                  disabled={searching}
                  onClick={() => void handleRefreshCatalog()}
                  className="inline-flex h-9 items-center rounded-full border border-atlas-border bg-white px-3.5 text-xs font-medium text-atlas-text hover:border-atlas-primary/50 disabled:opacity-60"
                >
                  Check Updates
                </button>
              </div>
            </form>

            {searching && (
              <StatusBanner
                tone="accent"
                loading
                estimatedSeconds={5}
                title={`Searching ${formatSensorName(selectedSensor)}`}
                detail="Finding the clearest satellite passes over your area."
              />
            )}
            {searchError && (
              <StatusBanner title="Search failed" detail={searchError} />
            )}
            {activeJob && (
              <StatusBanner
                tone="accent"
                loading={activeJob.state === "queued" || activeJob.state === "running"}
                estimatedSeconds={activeJob.job_type === "fetch" ? 18 : 6}
                progress={activeJob.progress_if_known}
                title={
                  activeJob.state === "ready"
                    ? "Satellite image ready"
                    : activeJob.state === "error"
                      ? "Download failed"
                      : "Fast parallel download in progress"
                }
                detail={activeJob.message}
              />
            )}

            {providerStatuses.length > 0 && discoveredItems.length === 0 && (
              <ul className="space-y-1.5 text-xs">
                {providerStatuses.map((ps) => (
                  <li
                    key={`${ps.sensor}-${ps.collection_id}`}
                    className="atlas-soft-panel px-3 py-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-atlas-text">
                        {formatSensorName(ps.sensor)}
                      </span>
                      <span className="tabular-mono rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-atlas-primary">
                        {formatProviderStatusPlain(ps.status)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-atlas-muted">
                      {ps.message}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            {/* 2-to-4 Satellite Pass Comparison Slots */}
            <div className="atlas-soft-panel space-y-2.5 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <GitCompareArrows
                    className="h-3.5 w-3.5 text-atlas-primary"
                    aria-hidden="true"
                  />
                  <h3 className="font-heading text-xs font-semibold text-atlas-text">
                    Compare Satellite Passes
                  </h3>
                  <span className="tabular-mono rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-atlas-primary shadow-sm">
                    {filledCompareCount} / {compareSlots.length}
                  </span>
                </div>
                {compareSlots.length < 4 && (
                  <button
                    type="button"
                    onClick={handleAddCompareSlot}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-atlas-primary shadow-sm transition-colors hover:bg-atlas-primary hover:text-white"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Add Slot</span>
                  </button>
                )}
              </div>

              <p className="text-[11px] text-atlas-muted">
              Supports same-region dates or different drawn regions side by side.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {compareSlots.map((slot, idx) => (
                  <div
                    key={`cmp-slot-${idx}`}
                    className={`flex items-center justify-between gap-1.5 rounded-2xl border px-2.5 py-2 transition-colors ${
                      slot
                        ? "border-atlas-primary/40 bg-white shadow-sm"
                        : "border-dashed border-atlas-border bg-white/60"
                    }`}
                  >
                    {slot ? (
                      <>
                        <div className="min-w-0">
                          <p className="tabular-mono truncate font-semibold text-atlas-text">
                            #{idx + 1} · {slot.acquired_at.slice(0, 10)}
                          </p>
                          <p className="truncate text-[10px] text-atlas-muted">
                            {slot.cloud_cover_pct !== null
                              ? `${slot.cloud_cover_pct.toFixed(0)}% clouds`
                              : "Cloud —"}{" "}
                            · {slot.is_prepared ? "Ready" : "Will download"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveCompareSlot(idx)}
                          aria-label={`Remove pass from slot ${idx + 1}`}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-atlas-muted transition-colors hover:bg-atlas-skySoft hover:text-atlas-text"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <div className="flex w-full items-center gap-1">
                        {readyScenesForSensor.length > 0 ? (
                          <select
                            aria-label={`Choose pass for comparison slot ${idx + 1}`}
                            value=""
                            onChange={(e) =>
                              handleAssignSlotScene(idx, e.target.value)
                            }
                            className="w-full truncate bg-transparent text-[11px] text-atlas-muted focus:outline-none"
                          >
                            <option value="">
                              Slot {idx + 1}: Pick ready pass…
                            </option>
                            {readyScenesForSensor.map((rs) => (
                              <option key={rs.scene_id} value={rs.scene_id}>
                                {rs.acquired_at.slice(0, 10)} (
                                {rs.cloud_cover_pct !== null
                                  ? `${rs.cloud_cover_pct.toFixed(0)}% cloud`
                                  : "Ready"}
                                )
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="truncate text-[11px] text-atlas-muted">
                            Slot {idx + 1}: Add below
                          </span>
                        )}
                        {compareSlots.length > 2 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCompareSlot(idx)}
                            aria-label={`Remove empty slot ${idx + 1}`}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-atlas-muted hover:text-atlas-text"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {compareError && (
                <StatusBanner title="Comparison failed" detail={compareError} />
              )}

              <button
                type="button"
                disabled={comparing || filledCompareCount < 2}
                onClick={() => void handleRunPassComparison()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-atlas-primary px-4 text-xs font-semibold text-white shadow-sm transition-all hover:bg-atlas-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {comparing
                    ? "Preparing Comparison & ML Scores…"
                    : `Compare ${Math.max(2, filledCompareCount)} Passes`}
                </span>
              </button>

              {comparedPasses.length >= 2 && (compareMl || loadingCompareMl) && (
                <div className="space-y-2 rounded-2xl border border-atlas-primary/25 bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold text-atlas-text">
                      Latest ML Comparison Result
                    </span>
                    {compareMl ? (
                      <span className="rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-semibold text-atlas-primary">
                        {compareMl.verdict_label}
                      </span>
                    ) : (
                      <span className="animate-pulse text-[10px] text-atlas-muted">
                        Scoring pixels…
                      </span>
                    )}
                  </div>

                  {compareMl && (
                    <>
                      <div className="grid grid-cols-3 gap-1.5 text-center">
                        <div className="rounded-xl bg-[#F8FAFE] px-2 py-1.5">
                          <p className="text-[9.5px] text-atlas-muted">Similarity</p>
                          <p className="tabular-mono text-xs font-bold text-[#2E7D32]">
                            {compareMl.similarity_score_0_100.toFixed(1)}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#F8FAFE] px-2 py-1.5">
                          <p className="text-[9.5px] text-atlas-muted">
                            {compareMl.different_regions ? "Contrast" : "ML Change"}
                          </p>
                          <p className="tabular-mono text-xs font-bold text-atlas-primary">
                            {compareMl.change_score_0_100.toFixed(1)}
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#F8FAFE] px-2 py-1.5">
                          <p className="text-[9.5px] text-atlas-muted">Confidence</p>
                          <p className="tabular-mono text-xs font-bold text-atlas-text">
                            {compareMl.confidence_score_0_100.toFixed(1)}
                          </p>
                        </div>
                      </div>
                      <p className="truncate text-[10.5px] text-atlas-muted">
                        Driver: <strong className="text-atlas-text">{compareMl.dominant_driver}</strong>
                      </p>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setCompareModalOpen(true)}
                    className="inline-flex h-7 w-full items-center justify-center rounded-full border border-atlas-primary/30 bg-atlas-skyTint text-[11px] font-semibold text-atlas-primary transition-colors hover:bg-atlas-skySoft"
                  >
                    Open Full ML Scores &amp; Heatmaps
                  </button>
                </div>
              )}
            </div>

            {/* Available Online Images */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <h3 className="font-heading text-sm font-semibold text-atlas-text">
                    Available Satellite Passes
                  </h3>
                  <span className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-primary">
                    {discoveredItems.length}
                  </span>
                </div>
                <span className="text-[10px] text-atlas-muted">
                  Auto cloud-masked
                </span>
              </div>

              {discoveredItems.length === 0 ? (
                <div className="atlas-soft-panel p-4 text-center text-xs text-atlas-muted">
                  Click <strong>Search Online</strong> to find clear satellite passes for this area, then click <strong>Download &amp; Open</strong>.
                </div>
              ) : (
                <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1 text-xs">
                  {discoveredItems.map((item) => {
                    const badge = cloudBadge(item.cloud_cover_pct);
                    const isDownloading = fetchingItemId === item.source_item_id;
                    return (
                      <li
                        key={item.scene_id}
                        className="atlas-soft-panel flex flex-col gap-2.5 p-3 transition-all duration-200 hover:-translate-y-0.5 hover:bg-atlas-skySoft/60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="tabular-mono font-semibold text-atlas-text">
                              {item.acquired_at.slice(0, 10)}
                            </p>
                            <span
                              className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.tone}`}
                            >
                              <Cloud className="h-2.5 w-2.5" aria-hidden="true" />
                              {badge.text}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              aria-pressed={isInCompareSlots(item.scene_id)}
                              onClick={() => handleToggleCompareItem(item)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                                isInCompareSlots(item.scene_id)
                                  ? "border-atlas-primary bg-atlas-skySoft text-atlas-primary"
                                  : "border-atlas-border bg-white text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
                              }`}
                            >
                              {isInCompareSlots(item.scene_id) ? (
                                <>
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                  <span>Added</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="h-3 w-3" aria-hidden="true" />
                                  <span>Compare</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={fetchingItemId !== null || comparing}
                              onClick={() => void handleFetchAndOpen(item, false)}
                              className="rounded-full border border-atlas-border bg-white px-2.5 py-1.5 text-[11px] font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary disabled:opacity-50"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              disabled={fetchingItemId !== null || comparing}
                              onClick={() => void handleFetchAndOpen(item, true)}
                              className="inline-flex items-center gap-1 rounded-full bg-atlas-primary px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-atlas-primary/90 disabled:opacity-50"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                              <span>
                                {isDownloading ? "Downloading…" : "Download & Open"}
                              </span>
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* Right: Map Preview & Layer Comparison */}
          <section
            aria-label="Scene footprint and raster layer explorer"
            className="atlas-card flex flex-col gap-3 p-4 xl:col-span-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border/60 pb-3">
              <div>
                <h2 className="font-heading text-base font-semibold text-atlas-text">
                  Map Preview
                </h2>
                <p className="text-xs text-atlas-muted">
                  {selectedScene
                    ? `${formatSensorName(selectedScene.sensor)} · ${selectedScene.acquired_at.slice(0, 10)}`
                    : "Download a pass on the left to preview crop health & cloud mask."}
                </p>
              </div>

              <div
                role="group"
                aria-label="Explorer raster layer"
                className="inline-flex rounded-full border border-atlas-border bg-atlas-skySoft p-1 text-xs"
              >
                {TILE_LAYERS.map((layer) => {
                  const active = activeLayer === layer.id;
                  return (
                    <button
                      key={layer.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveLayer(layer.id)}
                      className={`rounded-full px-3 py-1 font-medium transition-colors ${
                        active
                          ? "bg-atlas-primary text-white shadow-sm"
                          : "text-atlas-muted hover:text-atlas-text"
                      }`}
                    >
                      {layer.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {tileMetadataError && selectedSceneId && (
              <StatusBanner
                title="Image not ready"
                detail={tileMetadataError}
                action={<SceneRecoveryActions />}
              />
            )}

            <MapCompareView
              sceneId={selectedSceneId}
              tileMetadata={tileMetadata}
              compareLayer={activeLayer}
              loadingOverlay={loadingTileMetadata}
              footprintGeojson={selectedScene?.footprint_geojson ?? null}
              aoiBbox={parsedBbox}
              selectedPixel={selectedPixel}
              onPixelClick={handleMapClickPlot}
              drawAoiMode={drawAoiMode}
              onToggleDrawAoi={handleToggleDrawAoi}
              onAoiDrawn={(bbox) => {
                setDrawAoiMode(false);
                applyBbox(bbox, "Custom Drawn Box");
              }}
              onLocationSelect={(loc) => {
                applyBbox(loc.bbox, loc.label);
              }}
            />

            <MapLegend layer={activeLayer} metadata={tileMetadata} />

            <WeatherIntelligenceCard
              data={weatherData}
              loading={loadingWeather}
              error={weatherError}
              compact
              title="Weather Intelligence Overlay"
            />
          </section>
        </div>
      )}

      <PassCompareModal
        open={compareModalOpen}
        onClose={() => setCompareModalOpen(false)}
        passes={comparedPasses}
        temporalDelta={compareDelta}
        aiSummary={compareAi}
        loadingAi={loadingCompareAi}
        mlResult={compareMl}
        loadingMl={loadingCompareMl}
        aoiBbox={compareBbox}
        differentRegions={compareDifferentRegions}
      />
    </div>
  );
}
