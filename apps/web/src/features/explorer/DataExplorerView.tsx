"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Cloud,
  Crosshair,
  Download,
  MapPin,
  Search,
  Sparkles,
} from "lucide-react";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { MapCompareView } from "@/components/maps/MapCompareView";
import { MapLegend } from "@/components/maps/MapLegend";
import {
  getJobStatus,
  prepareScene,
  searchScenes,
  startFetchJob,
  triggerRefresh,
} from "@/lib/api/scenes";
import type {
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

  // Clear stale search results whenever centralized satellite changes
  useEffect(() => {
    setDiscoveredItems([]);
    setProviderStatuses([]);
    setSearchError(null);
    setActiveJob(null);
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
                              disabled={fetchingItemId !== null}
                              onClick={() => void handleFetchAndOpen(item, false)}
                              className="rounded-full border border-atlas-border bg-white px-2.5 py-1.5 text-[11px] font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary disabled:opacity-50"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              disabled={fetchingItemId !== null}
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
          </section>
        </div>
      )}
    </div>
  );
}
