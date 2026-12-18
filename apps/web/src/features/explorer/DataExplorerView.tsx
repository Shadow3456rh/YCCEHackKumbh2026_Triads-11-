"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SceneRecoveryActions } from "@/components/feedback/SceneRecoveryActions";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { MapCompareView } from "@/components/maps/MapCompareView";
import { MapLegend } from "@/components/maps/MapLegend";
import { ApiError } from "@/lib/api/client";
import {
  getJobStatus,
  importLocalDataset,
  prepareScene,
  searchScenes,
  startFetchJob,
  triggerRefresh,
  uploadLocalDataset,
} from "@/lib/api/scenes";
import type {
  JobStatus,
  ProviderSearchStatus,
  SceneRecord,
  SearchSensorFilter,
  SensorType,
} from "@/lib/api/types";
import {
  formatProviderStatusPlain,
  formatSceneAge,
  formatSensorName,
  sceneStatusTag,
  sortScenesForUi,
  TILE_LAYERS,
} from "@/lib/formatters";
import { formatCoordinates } from "@/lib/geo/location";
import { useAtlas } from "@/lib/state/atlas-context";

type ExplorerTab = "live" | "local";

export function DataExplorerView() {
  const router = useRouter();
  const {
    selectedRegion,
    setCustomRegion,
    selectedSensor,
    setSelectedSensor,
    mode,
    setMode,
    scenes,
    refreshScenes,
    upsertSceneInList,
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

  const [tab, setTab] = useState<ExplorerTab>(mode);

  // Live search state
  const defaultBbox = selectedRegion?.bbox ?? [78.75, 20.85, 79.05, 21.15];
  const [minLon, setMinLon] = useState<string>(defaultBbox[0].toString());
  const [minLat, setMinLat] = useState<string>(defaultBbox[1].toString());
  const [maxLon, setMaxLon] = useState<string>(defaultBbox[2].toString());
  const [maxLat, setMaxLat] = useState<string>(defaultBbox[3].toString());
  const [searchSensor, setSearchSensor] =
    useState<SearchSensorFilter>(selectedSensor);

  useEffect(() => {
    setSearchSensor(selectedSensor);
  }, [selectedSensor]);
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

  // Local import state
  const [localPath, setLocalPath] = useState<string>("");
  const [localSensor, setLocalSensor] = useState<"" | SensorType>("");
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  // Scene preparation & map AOI draw state
  const [preparingSceneId, setPreparingSceneId] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [drawAoiMode, setDrawAoiMode] = useState<boolean>(false);
  const [showCoords, setShowCoords] = useState<boolean>(false);

  useEffect(() => {
    setTab(mode);
  }, [mode]);

  useEffect(() => {
    if (!selectedRegion) return;
    setMinLon(selectedRegion.bbox[0].toString());
    setMinLat(selectedRegion.bbox[1].toString());
    setMaxLon(selectedRegion.bbox[2].toString());
    setMaxLat(selectedRegion.bbox[3].toString());
  }, [selectedRegion]);

  const parsedBbox: [number, number, number, number] | null = (() => {
    const nums = [minLon, minLat, maxLon, maxLat].map((v) => Number(v));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    return [nums[0], nums[1], nums[2], nums[3]];
  })();

  const handleTabChange = (nextTab: ExplorerTab) => {
    setTab(nextTab);
    setMode(nextTab);
  };

  const runSearch = async (bbox: [number, number, number, number]) => {
    setSearching(true);
    setSearchError(null);
    try {
      const cloudVal = maxCloud.trim() ? Number(maxCloud) : null;
      const result = await searchScenes({
        sensor: searchSensor,
        aoi: { bbox },
        start_date: startDate,
        end_date: endDate,
        max_cloud_cover:
          cloudVal !== null && Number.isFinite(cloudVal) ? cloudVal : null,
        limit: 20,
      });
      setDiscoveredItems(result.items);
      setProviderStatuses(result.provider_statuses);
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "Live catalog search failed",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedBbox) {
      setSearchError("Enter valid numeric WGS84 bounding coordinates.");
      return;
    }
    await runSearch(parsedBbox);
  };

  const handleToggleDrawAoi = () => {
    setDrawAoiMode((prev) => {
      const next = !prev;
      if (next) {
        selectScene(null);
        setTab("live");
        setMode("live");
      }
      return next;
    });
  };

  const handleRefreshCatalog = async () => {
    if (!parsedBbox) {
      setSearchError("Enter valid WGS84 coordinates before checking updates.");
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const cloudVal = maxCloud.trim() ? Number(maxCloud) : null;
      const job = await triggerRefresh({
        sensor: searchSensor,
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
        err instanceof Error ? err.message : "Catalog refresh failed",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleFetchAndAnalyze = async (item: SceneRecord) => {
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

      for (let attempt = 0; attempt < 90; attempt++) {
        if (
          job.state === "ready" ||
          job.state === "error" ||
          job.state === "no-new-data"
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 1200));
        job = await getJobStatus(job.job_id);
        setActiveJob(job);
      }

      if (job.state === "error") {
        setSearchError(job.message || "Fetch job failed.");
        return;
      }

      if (job.state === "ready" && job.scene_id) {
        setActiveJob({
          ...job,
          state: "running",
          message: `Downloaded raw bands for ${job.scene_id}; normalizing reflectance cube…`,
        });
        await prepareScene(job.scene_id, {});
        await refreshScenes();
        selectScene(job.scene_id);
        reloadRuntimeSceneData();
        setActiveJob({
          ...job,
          state: "ready",
          message: `Prepared ${job.scene_id} for live pixel inspection and map tiles.`,
        });
      }
    } catch (err) {
      setSearchError(
        err instanceof Error
          ? err.message
          : "Failed to fetch and prepare scene",
      );
    } finally {
      setFetchingItemId(null);
    }
  };

  const handleLocalImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localPath.trim()) {
      setImportError("Provide an allowlisted directory, manifest JSON, or .nc file path.");
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportMessage(null);
    setImportWarnings([]);

    try {
      const res = await importLocalDataset({
        input_path: localPath.trim(),
        sensor: localSensor || null,
        aoi: parsedBbox ? { bbox: parsedBbox } : null,
      });
      upsertSceneInList(res.scene);
      selectScene(res.scene.scene_id);
      setImportWarnings(res.validation_warnings);
      setImportMessage(
        `${res.created ? "Imported" : "Re-verified idempotent"} scene ${res.scene.scene_id}.`,
      );
    } catch (err) {
      setImportError(
        err instanceof ApiError
          ? `${err.errorCode ?? "IMPORT_ERROR"}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Local import failed",
      );
    } finally {
      setImporting(false);
    }
  };

  const handleUploadImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadFiles.length === 0) {
      setImportError("Select local manifest/COG or EMIT NetCDF files to upload.");
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportMessage(null);
    setImportWarnings([]);

    try {
      const res = await uploadLocalDataset(
        uploadFiles,
        localSensor || undefined,
      );
      upsertSceneInList(res.scene);
      selectScene(res.scene.scene_id);
      setImportWarnings(res.validation_warnings);
      setImportMessage(`Uploaded and registered ${res.scene.scene_id}.`);
      setUploadFiles([]);
    } catch (err) {
      setImportError(
        err instanceof ApiError
          ? `${err.errorCode ?? "UPLOAD_ERROR"}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Upload failed",
      );
    } finally {
      setImporting(false);
    }
  };

  const handlePrepare = async (sceneId: string, openMicroscope = false) => {
    setPreparingSceneId(sceneId);
    setPrepareError(null);
    try {
      await prepareScene(sceneId, {});
      await refreshScenes();
      selectScene(sceneId);
      reloadRuntimeSceneData();
      if (openMicroscope) {
        router.push("/microscope");
      }
    } catch (err) {
      setPrepareError(
        err instanceof ApiError
          ? `${err.errorCode ?? "PREPARE_ERROR"}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Scene preparation failed",
      );
    } finally {
      setPreparingSceneId(null);
    }
  };

  const sortedScenes = sortScenesForUi(scenes);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left acquisition & scene selection panel */}
        <section
          aria-label="Satellite acquisition and local dataset controls"
          className="atlas-card space-y-4 p-4 xl:col-span-4"
        >
          <div
            role="tablist"
            aria-label="Data acquisition mode"
            className="grid grid-cols-2 rounded-full border border-atlas-border bg-atlas-skySoft p-1 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "live"}
              onClick={() => handleTabChange("live")}
              className={`rounded-full py-1.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                tab === "live"
                  ? "bg-atlas-primary text-white shadow-sm"
                  : "text-atlas-muted hover:text-atlas-text"
              }`}
            >
              Live Satellite
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "local"}
              onClick={() => handleTabChange("local")}
              className={`rounded-full py-1.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                tab === "local"
                  ? "bg-atlas-primary text-white shadow-sm"
                  : "text-atlas-muted hover:text-atlas-text"
              }`}
            >
              Local Dataset
            </button>
          </div>

          {tab === "live" ? (
            <div className="space-y-3">
              <form onSubmit={(e) => void handleSearch(e)} className="space-y-3 text-xs">
                <div className="flex items-center justify-between rounded-md border border-atlas-border bg-atlas-bg/50 px-2.5 py-1.5">
                  <span className="text-[11px] text-atlas-muted">
                    Selected Area:{" "}
                    <span className="tabular-mono font-medium text-atlas-text">
                      {minLon}, {minLat} → {maxLon}, {maxLat}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCoords((v) => !v)}
                    className="text-[11px] font-medium text-atlas-primary hover:underline"
                  >
                    {showCoords ? "Hide Area" : "Edit Area"}
                  </button>
                </div>

                {showCoords && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label className="space-y-1">
                      <span className="text-atlas-muted">Min Lon</span>
                      <input
                        type="text"
                        value={minLon}
                        onChange={(e) => setMinLon(e.target.value)}
                        className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-atlas-muted">Min Lat</span>
                      <input
                        type="text"
                        value={minLat}
                        onChange={(e) => setMinLat(e.target.value)}
                        className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-atlas-muted">Max Lon</span>
                      <input
                        type="text"
                        value={maxLon}
                        onChange={(e) => setMaxLon(e.target.value)}
                        className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-atlas-muted">Max Lat</span>
                      <input
                        type="text"
                        value={maxLat}
                        onChange={(e) => setMaxLat(e.target.value)}
                        className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-atlas-muted">Satellite</span>
                    <select
                      value={searchSensor}
                      onChange={(e) => {
                        const next = e.target.value as SearchSensorFilter;
                        setSearchSensor(next);
                        setSelectedSensor(next);
                      }}
                      className="w-full rounded-full border border-atlas-border bg-atlas-skyTint px-3 py-1.5 text-atlas-text"
                    >
                      <option value="all">All Satellites</option>
                      <option value="sentinel2">Sentinel-2 (10–20 m)</option>
                      <option value="emit">NASA EMIT (60 m)</option>
                      <option value="landsat">Landsat 8/9 (30 m)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-atlas-muted">Max Clouds %</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={maxCloud}
                      onChange={(e) => setMaxCloud(e.target.value)}
                      className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-atlas-muted">Start Date</span>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-atlas-muted">End Date</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={searching}
                    title="Search live Sentinel-2 and NASA EMIT satellite catalogs"
                    className="inline-flex items-center justify-center rounded-lg border border-atlas-primary bg-atlas-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-atlas-primary/90 disabled:opacity-60"
                  >
                    {searching ? "Searching…" : "Search Satellites"}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleDrawAoi}
                    aria-pressed={drawAoiMode}
                    className={`inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      drawAoiMode
                        ? "border-atlas-primary bg-atlas-primary/10 text-atlas-primary"
                        : "border-atlas-border bg-atlas-surface text-atlas-text hover:border-atlas-primary/50"
                    }`}
                  >
                    {drawAoiMode ? "Stop Drawing" : "Draw Area on Map"}
                  </button>
                  <button
                    type="button"
                    disabled={searching}
                    onClick={() => void handleRefreshCatalog()}
                    className="inline-flex items-center justify-center rounded-lg border border-atlas-border bg-atlas-surface px-3 py-1.5 text-xs font-medium text-atlas-text hover:border-atlas-primary/50 disabled:opacity-60"
                  >
                    Check Updates
                  </button>
                </div>
              </form>

              {searching && (
                <StatusBanner
                  tone="accent"
                  loading
                  estimatedSeconds={6}
                  title="Searching satellites"
                  detail="Checking Sentinel-2, NASA EMIT & Landsat 8/9 for your selected area."
                />
              )}

              {searchError && (
                <StatusBanner title="Search failed" detail={searchError} />
              )}

              {activeJob && (
                <StatusBanner
                  tone="accent"
                  loading={activeJob.state === "queued" || activeJob.state === "running"}
                  estimatedSeconds={activeJob.job_type === "fetch" ? 45 : 8}
                  progress={activeJob.progress_if_known}
                  title={
                    activeJob.state === "ready"
                      ? "Satellite image ready"
                      : activeJob.state === "error"
                        ? "Download failed"
                        : "Downloading satellite image"
                  }
                  detail={activeJob.message}
                />
              )}

              {providerStatuses.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-atlas-muted">
                    Satellite Status
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    {providerStatuses.map((ps) => (
                      <li
                        key={`${ps.sensor}-${ps.collection_id}`}
                        className="rounded-md border border-atlas-border bg-atlas-bg/60 p-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-atlas-text">
                            {formatSensorName(ps.sensor)}
                          </span>
                          <span className="tabular-mono text-[11px] text-atlas-primary">
                            {formatProviderStatusPlain(ps.status)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-atlas-muted">
                          {ps.message}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {discoveredItems.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-atlas-muted">
                      Available Images
                    </p>
                    <span className="tabular-mono rounded border border-atlas-border bg-atlas-bg px-1.5 py-0.5 text-[10px] text-atlas-muted">
                      {discoveredItems.length}
                    </span>
                  </div>
                  <ul className="max-h-56 space-y-2 overflow-y-auto pr-1 text-xs">
                    {discoveredItems.map((item) => (
                      <li
                        key={item.scene_id}
                        className="rounded-lg border border-atlas-border bg-atlas-bg/50 p-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-atlas-text">
                              {formatSensorName(item.sensor)} · {item.acquired_at.slice(0, 10)}
                            </p>
                            <p className="text-[11px] text-atlas-muted">
                              Cloud cover:{" "}
                              {item.cloud_cover_pct !== null
                                ? `${item.cloud_cover_pct.toFixed(0)}%`
                                : "—"}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={fetchingItemId !== null}
                            onClick={() => void handleFetchAndAnalyze(item)}
                            className="shrink-0 rounded-md border border-atlas-primary px-2.5 py-1 text-[11px] font-medium text-atlas-primary hover:bg-atlas-primary/5 disabled:opacity-50"
                          >
                            {fetchingItemId === item.source_item_id
                              ? "Downloading…"
                              : "Download & Prepare"}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <form onSubmit={(e) => void handleLocalImport(e)} className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="font-medium text-atlas-text">
                    Folder or File Path
                  </span>
                  <input
                    type="text"
                    placeholder="e.g. datasets/local/nagpur_scene/manifest.json"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    className="tabular-mono w-full rounded-md border border-atlas-border bg-atlas-bg px-2.5 py-1.5 text-atlas-text"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-atlas-muted">Satellite Type</span>
                  <select
                    value={localSensor}
                    onChange={(e) =>
                      setLocalSensor(e.target.value as "" | SensorType)
                    }
                    className="w-full rounded-md border border-atlas-border bg-atlas-bg px-2 py-1.5 text-atlas-text"
                  >
                    <option value="">Detect automatically</option>
                    <option value="sentinel2">Sentinel-2</option>
                    <option value="emit">NASA EMIT</option>
                    <option value="landsat">Landsat 8/9</option>
                  </select>
                </label>

                <button
                  type="submit"
                  disabled={importing}
                  className="inline-flex items-center justify-center rounded-lg border border-atlas-primary bg-atlas-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-atlas-primary/90 disabled:opacity-60"
                >
                  {importing ? "Checking files…" : "Add Local Image"}
                </button>
              </form>

              <form
                onSubmit={(e) => void handleUploadImport(e)}
                className="space-y-2 border-t border-atlas-border pt-3"
              >
                <label className="block space-y-1">
                  <span className="font-medium text-atlas-text">
                    Upload Image Files
                  </span>
                  <input
                    type="file"
                    multiple
                    onChange={(e) =>
                      setUploadFiles(Array.from(e.target.files ?? []))
                    }
                    className="block w-full text-xs text-atlas-muted file:mr-2 file:rounded-md file:border file:border-atlas-border file:bg-atlas-bg file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-atlas-text"
                  />
                </label>
                {uploadFiles.length > 0 && (
                  <button
                    type="submit"
                    disabled={importing}
                    className="rounded-lg border border-atlas-border bg-atlas-surface px-3 py-1.5 text-xs font-medium text-atlas-text hover:border-atlas-primary/50"
                  >
                    Upload &amp; Add
                  </button>
                )}
              </form>

              {importing && (
                <StatusBanner
                  tone="accent"
                  loading
                  estimatedSeconds={4}
                  title="Checking local files"
                  detail="Verifying map alignment and bands."
                />
              )}
              {importError && (
                <StatusBanner title="Could not add local image" detail={importError} />
              )}
              {importMessage && (
                <StatusBanner
                  tone="accent"
                  title={importMessage}
                  detail={
                    importWarnings.length > 0
                      ? importWarnings.join(" | ")
                      : "Verified and saved locally."
                  }
                />
              )}
            </div>
          )}

          {/* Shared Registered Scene Catalog */}
          <div className="space-y-2 border-t border-atlas-border pt-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <h2 className="font-heading text-sm font-semibold text-atlas-text">
                  Saved Images
                </h2>
                <span className="tabular-mono rounded border border-atlas-border bg-atlas-bg px-1.5 py-0.5 text-[10px] text-atlas-muted">
                  {sortedScenes.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void refreshScenes()}
                className="text-[11px] font-medium text-atlas-primary hover:underline"
              >
                Refresh
              </button>
            </div>

            {preparingSceneId && (
              <StatusBanner
                tone="accent"
                loading
                estimatedSeconds={5}
                title="Preparing satellite image"
                detail="Getting map ready for your selected area."
              />
            )}
            {prepareError && (
              <StatusBanner title="Could not prepare image" detail={prepareError} />
            )}

            {sortedScenes.length === 0 ? (
              <p className="text-xs text-atlas-muted">
                No satellite images yet. Search online or add local files above.
              </p>
            ) : (
              <ul className="max-h-72 space-y-2 overflow-y-auto pr-1 text-xs">
                {sortedScenes.map((scene) => {
                  const isSelected = scene.scene_id === selectedSceneId;
                  return (
                    <li
                      key={scene.scene_id}
                      className={`rounded-lg border p-2.5 transition-colors ${
                        isSelected
                          ? "border-atlas-primary bg-atlas-primary/5"
                          : "border-atlas-border bg-atlas-bg/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-atlas-text">
                            {formatSensorName(scene.sensor)} · {scene.acquired_at.slice(0, 10)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-atlas-muted">
                            {sceneStatusTag(scene)} · {formatSceneAge(scene.acquired_at)} ·{" "}
                            {scene.acquisition_mode === "live" ? "Online" : "Local"}
                          </p>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => selectScene(scene.scene_id)}
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                            isSelected
                              ? "border-atlas-primary bg-atlas-primary text-white"
                              : "border-atlas-border bg-atlas-surface text-atlas-text hover:border-atlas-primary/50"
                          }`}
                        >
                          {isSelected ? "Selected" : "Select"}
                        </button>
                        {(scene.status === "fetched_raw" ||
                          scene.status === "partial_coverage") && (
                          <button
                            type="button"
                            disabled={preparingSceneId === scene.scene_id}
                            onClick={() => void handlePrepare(scene.scene_id, false)}
                            className="rounded-md border border-atlas-border bg-atlas-surface px-2 py-1 text-[11px] font-medium text-atlas-text hover:border-atlas-primary/50 disabled:opacity-60"
                          >
                            {preparingSceneId === scene.scene_id
                              ? "Preparing…"
                              : scene.is_prepared
                                ? "Re-prepare"
                                : "Prepare"}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={preparingSceneId === scene.scene_id}
                          onClick={() => {
                            if (
                              !scene.is_prepared &&
                              (scene.status === "fetched_raw" ||
                                scene.status === "partial_coverage")
                            ) {
                              void handlePrepare(scene.scene_id, true);
                              return;
                            }
                            selectScene(scene.scene_id);
                            router.push("/microscope");
                          }}
                          className="rounded-md border border-atlas-primary/40 bg-atlas-surface px-2 py-1 text-[11px] font-medium text-atlas-primary hover:bg-atlas-primary/5 disabled:opacity-60"
                        >
                          {scene.is_prepared
                            ? "Inspect in Microscope"
                            : scene.status === "fetched_raw" ||
                                scene.status === "partial_coverage"
                              ? "Prepare & Inspect"
                              : "Open Image"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Right dominant map comparison & layer preview */}
        <section
          aria-label="Scene footprint and raster layer explorer"
          className="atlas-card flex flex-col gap-3 p-4 xl:col-span-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border pb-3">
            <div>
              <h2 className="font-heading text-base font-semibold text-atlas-text">
                Map Preview
              </h2>
              <p className="text-xs text-atlas-muted">
                {selectedScene
                  ? `${formatSensorName(selectedScene.sensor)} · ${selectedScene.acquired_at.slice(0, 10)}`
                  : "Pick a satellite image on the left to view it here."}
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
                    className={`rounded-full px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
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
            loadingOverlay={loadingTileMetadata || Boolean(preparingSceneId)}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={parsedBbox}
            selectedPixel={selectedPixel}
            onPixelClick={(lon, lat) => setSelectedPixel({ lon, lat })}
            drawAoiMode={drawAoiMode}
            onToggleDrawAoi={handleToggleDrawAoi}
            onAoiDrawn={(bbox) => {
              setMinLon(bbox[0].toString());
              setMinLat(bbox[1].toString());
              setMaxLon(bbox[2].toString());
              setMaxLat(bbox[3].toString());
              setDrawAoiMode(false);
              setTab("live");
              setMode("live");
              void runSearch(bbox);
            }}
            onLocationSelect={(loc) => {
              setCustomRegion({
                id: "custom-location-aoi",
                label: loc.label,
                stateName: loc.stateName,
                bboxLabel: `${formatCoordinates(loc.bbox[0], loc.bbox[1], 2)} – ${formatCoordinates(loc.bbox[2], loc.bbox[3], 2)}`,
                bbox: loc.bbox,
              });
              setMinLon(loc.bbox[0].toString());
              setMinLat(loc.bbox[1].toString());
              setMaxLon(loc.bbox[2].toString());
              setMaxLat(loc.bbox[3].toString());
              setTab("live");
              setMode("live");
              void runSearch(loc.bbox);
            }}
          />

          <MapLegend layer={activeLayer} metadata={tileMetadata} />
        </section>
      </div>
    </div>
  );
}
