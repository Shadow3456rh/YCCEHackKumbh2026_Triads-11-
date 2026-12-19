"use client";

import React, { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Cloud,
  Crosshair,
  Download,
  MapPin,
  Satellite,
  Search,
} from "lucide-react";
import { StatusBanner } from "@/components/feedback/StatusBanner";
import { MapCompareView } from "@/components/maps/MapCompareView";
import { MapLegend } from "@/components/maps/MapLegend";
import {
  getJobStatus,
  prepareScene,
  searchScenes,
  startFetchJob,
} from "@/lib/api/scenes";
import type { JobStatus, SceneRecord } from "@/lib/api/types";
import { sceneStatusTag, TILE_LAYERS } from "@/lib/formatters";
import { useNasaAtlas } from "./nasa-context";

function boxAround(lon: number, lat: number, half = 0.15): [number, number, number, number] {
  return [
    Number(Math.max(-180, lon - half).toFixed(4)),
    Number(Math.max(-85, lat - half).toFixed(4)),
    Number(Math.min(180, lon + half).toFixed(4)),
    Number(Math.min(85, lat + half).toFixed(4)),
  ];
}

export function NasaExplorerView() {
  const router = useRouter();
  const {
    scenes,
    refreshScenes,
    area,
    setArea,
    selectedSceneId,
    selectedScene,
    selectScene,
    activeLayer,
    setActiveLayer,
    selectedPixel,
    setSelectedPixel,
    tileMetadata,
    loadingTileMetadata,
    reloadRuntime,
  } = useNasaAtlas();

  const [step, setStep] = useState<"area" | "search">("area");
  const [pinLat, setPinLat] = useState(
    ((area.bbox[1] + area.bbox[3]) / 2).toFixed(4),
  );
  const [pinLon, setPinLon] = useState(
    ((area.bbox[0] + area.bbox[2]) / 2).toFixed(4),
  );
  const [drawMode, setDrawMode] = useState(false);

  const [startDate, setStartDate] = useState("2025-01-01");
  const [endDate, setEndDate] = useState("2026-12-31");
  const [maxCloud, setMaxCloud] = useState("60");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<SceneRecord[]>([]);
  const [activeJob, setActiveJob] = useState<JobStatus | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const applyArea = useCallback(
    (bbox: [number, number, number, number], label: string) => {
      setArea({ label, bbox });
      setPinLat(((bbox[1] + bbox[3]) / 2).toFixed(4));
      setPinLon(((bbox[0] + bbox[2]) / 2).toFixed(4));
    },
    [setArea],
  );

  const handlePlot = (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(pinLat);
    const lon = Number(pinLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    applyArea(boxAround(lon, lat), `${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E`);
    setSelectedPixel({ lon, lat });
  };

  const handleSearchEmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchScenes({
        sensor: "emit",
        aoi: { bbox: area.bbox },
        start_date: startDate,
        end_date: endDate,
        max_cloud_cover: Number(maxCloud) || null,
        limit: 25,
      });
      setDiscovered(res.items);
      if (res.items.length === 0) {
        setSearchError(
          res.provider_statuses[0]?.message ||
            "No NASA EMIT swaths intersected this box and date window. Try widening the dates or box size.",
        );
      }
      await refreshScenes();
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "NASA CMR search failed.",
      );
    } finally {
      setSearching(false);
    }
  };

  const handleDownloadAndOpen = async (item: SceneRecord, openMicroscope: boolean) => {
    setBusyId(item.source_item_id);
    setSearchError(null);
    try {
      if (item.is_prepared) {
        selectScene(item.scene_id);
        reloadRuntime();
        if (openMicroscope) router.push("/nasa/microscope");
        return;
      }

      let job = await startFetchJob({
        sensor: "emit",
        source_item_id: item.source_item_id,
        aoi: { bbox: area.bbox },
        collection_id: item.collection_id,
      });
      setActiveJob(job);

      for (let i = 0; i < 240; i++) {
        if (job.state === "ready" || job.state === "error") break;
        await new Promise((r) => setTimeout(r, 1200));
        job = await getJobStatus(job.job_id);
        setActiveJob(job);
      }
      if (job.state === "error" || !job.scene_id) {
        setSearchError(job.message || "NASA EMIT download failed.");
        return;
      }

      setActiveJob({
        ...job,
        state: "running",
        progress_if_known: 0.92,
        message: "Orthorectifying GLT & building 285-band memmap cube…",
      });
      await prepareScene(job.scene_id, {});
      await refreshScenes();
      selectScene(job.scene_id);
      reloadRuntime();
      setActiveJob({
        ...job,
        state: "ready",
        progress_if_known: 1.0,
        message: "NASA EMIT 285-band granule ready!",
      });
      if (openMicroscope) {
        router.push("/nasa/microscope");
      }
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "Could not fetch/prepare EMIT granule.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const displayList = discovered.length > 0 ? discovered : scenes;

  return (
    <div className="atlas-enter space-y-4">
      <section className="atlas-card flex flex-wrap items-center justify-between gap-3 bg-[linear-gradient(135deg,#FFFFFF_0%,#EEF5FF_100%)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setStep("area")}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-semibold ${
              step === "area"
                ? "bg-atlas-primary text-white"
                : "bg-atlas-skySoft text-atlas-primary"
            }`}
          >
            <span className="tabular-mono">1</span>
            <span>Plot Swath Area</span>
          </button>
          <ArrowRight className="h-3.5 w-3.5 text-atlas-muted" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setStep("search")}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-semibold ${
              step === "search"
                ? "bg-atlas-primary text-white"
                : "bg-atlas-skySoft text-atlas-primary"
            }`}
          >
            <span className="tabular-mono">2</span>
            <span>NASA EMIT Granules</span>
          </button>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full bg-atlas-spaceDeep px-3 py-1 text-[11px] font-medium text-white">
          <Satellite className="h-3 w-3 text-atlas-spaceGlow" aria-hidden="true" />
          <span>NASA Earthdata CMR · 285 Hyperspectral Bands</span>
        </span>
      </section>

      {step === "area" ? (
        <section className="atlas-card space-y-3 p-4">
          <form
            onSubmit={handlePlot}
            className="atlas-soft-panel flex flex-wrap items-end justify-between gap-3 p-3 text-xs"
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="w-32 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">Latitude</span>
                <input
                  value={pinLat}
                  onChange={(e) => setPinLat(e.target.value)}
                  className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3"
                />
              </label>
              <label className="w-32 space-y-1">
                <span className="pl-1 text-[10px] font-medium text-atlas-muted">Longitude</span>
                <input
                  value={pinLon}
                  onChange={(e) => setPinLon(e.target.value)}
                  className="tabular-mono block h-9 w-full rounded-full border border-atlas-border bg-white px-3"
                />
              </label>
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-atlas-border bg-white px-3.5 text-xs font-medium hover:border-atlas-primary/60"
              >
                <Crosshair className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
                <span>Plot Area</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawMode((v) => !v)}
                className={`h-9 rounded-full border px-3.5 text-xs font-medium ${
                  drawMode
                    ? "border-atlas-primary bg-atlas-primary text-white"
                    : "border-atlas-border bg-white"
                }`}
              >
                {drawMode ? "Stop Drawing" : "Draw Box"}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-medium shadow-sm">
                <MapPin className="h-3.5 w-3.5 text-atlas-primary" aria-hidden="true" />
                {area.label}
              </span>
              <button
                type="button"
                onClick={() => setStep("search")}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-atlas-primary px-5 text-xs font-semibold text-white hover:bg-atlas-primary/90"
              >
                <span>Next: Search NASA</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </form>

          <MapCompareView
            sceneId={selectedScene?.is_prepared ? selectedSceneId : null}
            tileMetadata={tileMetadata}
            compareLayer={activeLayer}
            loadingOverlay={loadingTileMetadata}
            footprintGeojson={selectedScene?.footprint_geojson ?? null}
            aoiBbox={area.bbox}
            selectedPixel={selectedPixel}
            onPixelClick={(lon, lat) => {
              applyArea(boxAround(lon, lat), `${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E`);
              setSelectedPixel({ lon, lat });
            }}
            drawAoiMode={drawMode}
            onToggleDrawAoi={() => setDrawMode((v) => !v)}
            onAoiDrawn={(bbox) => {
              setDrawMode(false);
              applyArea(bbox, "Custom EMIT Box");
            }}
            onLocationSelect={(loc) => applyArea(loc.bbox, loc.label)}
          />
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <section className="atlas-card space-y-4 p-5 xl:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-heading text-base font-semibold text-atlas-text">
                  Search NASA EMIT L2A
                </h2>
                <p className="tabular-mono text-[11px] text-atlas-muted">
                  {area.bbox.map((v) => v.toFixed(2)).join(", ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep("area")}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-atlas-border bg-atlas-skyTint px-3 text-xs font-medium text-atlas-primary"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Change Area</span>
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSearchEmit(e)}
              className="atlas-soft-panel space-y-3 p-3.5 text-xs"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="pl-1 text-[11px] text-atlas-muted">From Date</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="tabular-mono w-full rounded-full border border-atlas-border bg-white px-3 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="pl-1 text-[11px] text-atlas-muted">To Date</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="tabular-mono w-full rounded-full border border-atlas-border bg-white px-3 py-1.5"
                  />
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="inline-flex items-center gap-1 text-[11px] text-atlas-muted">
                    <Cloud className="h-3 w-3 text-atlas-primary" aria-hidden="true" />
                    Cloud Intensity
                  </span>
                  <span className="tabular-mono text-[11px] font-semibold text-atlas-primary">
                    ≤ {maxCloud}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Number(maxCloud)}
                  onChange={(e) => setMaxCloud(e.target.value)}
                  className="cloud-intensity-slider w-full cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, #2457D6 0%, #38BDF8 ${maxCloud}%, #DCE3EB ${maxCloud}%, #DCE3EB 100%)`,
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={searching}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-atlas-primary px-5 text-xs font-semibold text-white hover:bg-atlas-primary/90 disabled:opacity-60"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{searching ? "Searching CMR…" : "Search NASA CMR"}</span>
              </button>
            </form>

            {searching && (
              <StatusBanner
                tone="accent"
                loading
                estimatedSeconds={6}
                title="Querying NASA Earthdata CMR"
                detail="Finding EMIT L2A hyperspectral granules over your area."
              />
            )}
            {searchError && (
              <StatusBanner title="NASA EMIT notice" detail={searchError} />
            )}
            {activeJob && (
              <StatusBanner
                tone="accent"
                loading={activeJob.state === "queued" || activeJob.state === "running"}
                estimatedSeconds={60}
                progress={activeJob.progress_if_known}
                title={
                  activeJob.state === "ready"
                    ? "NASA EMIT granule ready"
                    : activeJob.state === "error"
                      ? "Download failed"
                      : "Downloading EMIT NetCDF"
                }
                detail={activeJob.message}
              />
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-heading text-sm font-semibold text-atlas-text">
                  {discovered.length > 0 ? "Search Results" : "Indexed EMIT Granules"} ({displayList.length})
                </h3>
                <span className="text-[10px] text-atlas-muted">NetCDF L2A</span>
              </div>
              <ul className="max-h-[420px] space-y-2 overflow-y-auto pr-1 text-xs">
                {displayList.map((item) => (
                  <li
                    key={item.scene_id}
                    className="atlas-soft-panel flex items-center justify-between gap-2 p-3"
                  >
                    <div className="min-w-0">
                      <p className="tabular-mono truncate font-semibold text-atlas-text">
                        {item.acquired_at.slice(0, 10)}
                      </p>
                      <p className="truncate text-[10px] text-atlas-muted">
                        {sceneStatusTag(item)} ·{" "}
                        {item.cloud_cover_pct !== null
                          ? `${item.cloud_cover_pct.toFixed(0)}% clouds`
                          : "ISS swath"}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleDownloadAndOpen(item, true)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-atlas-primary px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-atlas-primary/90 disabled:opacity-50"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {busyId === item.source_item_id
                          ? "Downloading…"
                          : item.is_prepared
                            ? "Open"
                            : "Download & Open"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="atlas-card flex flex-col gap-3 p-4 xl:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-atlas-border/60 pb-3">
              <div>
                <h2 className="font-heading text-base font-semibold text-atlas-text">
                  EMIT Map Preview
                </h2>
                <p className="text-xs text-atlas-muted">
                  {selectedScene
                    ? `${selectedScene.acquired_at.slice(0, 10)} · ${selectedScene.source_item_id.slice(0, 34)}`
                    : "Download a NASA EMIT granule to preview its swath."}
                </p>
              </div>
              <div className="inline-flex rounded-full border border-atlas-border bg-atlas-skySoft p-1 text-xs">
                {TILE_LAYERS.map((layer) => (
                  <button
                    key={layer.id}
                    type="button"
                    aria-pressed={activeLayer === layer.id}
                    onClick={() => setActiveLayer(layer.id)}
                    className={`rounded-full px-3 py-1 font-medium ${
                      activeLayer === layer.id
                        ? "bg-atlas-primary text-white"
                        : "text-atlas-muted"
                    }`}
                  >
                    {layer.label}
                  </button>
                ))}
              </div>
            </div>

            <MapCompareView
              sceneId={selectedScene?.is_prepared ? selectedSceneId : null}
              tileMetadata={tileMetadata}
              compareLayer={activeLayer}
              loadingOverlay={loadingTileMetadata}
              footprintGeojson={selectedScene?.footprint_geojson ?? null}
              aoiBbox={area.bbox}
              selectedPixel={selectedPixel}
              onPixelClick={(lon, lat) => setSelectedPixel({ lon, lat })}
              onLocationSelect={(loc) => applyArea(loc.bbox, loc.label)}
            />
            <MapLegend layer={activeLayer} metadata={tileMetadata} />
          </section>
        </div>
      )}
    </div>
  );
}
