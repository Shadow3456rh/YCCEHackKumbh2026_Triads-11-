"use client";

import React, { useState } from "react";
import type { SceneTileMetadataResponse, TileLayerType } from "@/lib/api/types";
import { TILE_LAYERS } from "@/lib/formatters";
import type { SelectedLocationInfo } from "@/lib/geo/location";
import type { PixelCoordinate } from "@/lib/state/atlas-context";
import { AtlasMap, type ViewportState } from "./AtlasMap";

export type CompareMode = "single" | "swipe" | "split";

interface MapCompareViewProps {
  sceneId: string | null;
  tileMetadata: SceneTileMetadataResponse | null;
  compareLayer: TileLayerType;
  footprintGeojson?: Record<string, unknown> | null;
  aoiBbox?: [number, number, number, number] | null;
  selectedPixel?: PixelCoordinate | null;
  onPixelClick?: (lon: number, lat: number, clickTs: number) => void;
  drawAoiMode?: boolean;
  onToggleDrawAoi?: () => void;
  onAoiDrawn?: (bbox: [number, number, number, number]) => void;
  onLocationSelect?: (location: SelectedLocationInfo) => void;
  loadingOverlay?: boolean;
}

export function MapCompareView({
  sceneId,
  tileMetadata,
  compareLayer,
  footprintGeojson,
  aoiBbox,
  selectedPixel,
  onPixelClick,
  drawAoiMode = false,
  onToggleDrawAoi,
  onAoiDrawn,
  onLocationSelect,
  loadingOverlay = false,
}: MapCompareViewProps) {
  const [compareMode, setCompareMode] = useState<CompareMode>("single");
  const [swipePct, setSwipePct] = useState<number>(55);
  const [sharedViewport, setSharedViewport] = useState<ViewportState | null>(
    null,
  );

  const compareLayerLabel =
    TILE_LAYERS.find((item) => item.id === compareLayer)?.label ??
    compareLayer.toUpperCase();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Map comparison mode"
          className="inline-flex rounded-lg border border-atlas-border bg-atlas-bg p-0.5 text-xs"
        >
          {(
            [
              { id: "single", label: "Single View" },
              { id: "swipe", label: "Swipe Compare" },
              { id: "split", label: "Side-by-Side" },
            ] as const
          ).map((opt) => {
            const active = compareMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCompareMode(opt.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                  active
                    ? "bg-atlas-surface text-atlas-primary shadow-sm"
                    : "text-atlas-muted hover:text-atlas-text"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {compareMode === "swipe" && (
          <label className="flex items-center gap-2 text-xs text-atlas-muted">
            <span>Photo vs Map</span>
            <input
              type="range"
              min={5}
              max={95}
              value={swipePct}
              aria-label="Swipe split percentage between real photo and map layer"
              onChange={(e) => setSwipePct(Number(e.target.value))}
              className="accent-atlas-primary"
            />
            <span className="tabular-mono text-atlas-text">{swipePct}%</span>
          </label>
        )}
      </div>

      {compareMode === "single" && (
        <AtlasMap
          sceneId={sceneId}
          tileMetadata={tileMetadata}
          layer={compareLayer}
          footprintGeojson={footprintGeojson}
          aoiBbox={aoiBbox}
          selectedPixel={selectedPixel}
          onPixelClick={onPixelClick}
          drawAoiMode={drawAoiMode}
          onToggleDrawAoi={onToggleDrawAoi}
          onAoiDrawn={onAoiDrawn}
          onLocationSelect={onLocationSelect}
          loadingOverlay={loadingOverlay}
          heightClass="h-[480px] sm:h-[560px]"
          ariaLabel={`Map showing ${compareLayer} layer`}
        />
      )}

      {compareMode === "split" && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-atlas-muted">
              Real Photo
            </p>
            <AtlasMap
              sceneId={sceneId}
              tileMetadata={tileMetadata}
              layer="rgb"
              footprintGeojson={footprintGeojson}
              aoiBbox={aoiBbox}
              selectedPixel={selectedPixel}
              onPixelClick={onPixelClick}
              drawAoiMode={drawAoiMode}
              onToggleDrawAoi={onToggleDrawAoi}
              onAoiDrawn={onAoiDrawn}
              onLocationSelect={onLocationSelect}
              loadingOverlay={loadingOverlay}
              viewport={sharedViewport}
              onViewportChange={setSharedViewport}
              heightClass="h-[420px] sm:h-[480px]"
              ariaLabel="Synchronized RGB map view"
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-atlas-muted">
              {compareLayerLabel}
            </p>
            <AtlasMap
              sceneId={sceneId}
              tileMetadata={tileMetadata}
              layer={compareLayer}
              footprintGeojson={footprintGeojson}
              aoiBbox={aoiBbox}
              selectedPixel={selectedPixel}
              onPixelClick={onPixelClick}
              drawAoiMode={drawAoiMode}
              onToggleDrawAoi={onToggleDrawAoi}
              onAoiDrawn={onAoiDrawn}
              compact
              viewport={sharedViewport}
              onViewportChange={setSharedViewport}
              heightClass="h-[420px] sm:h-[480px]"
              ariaLabel={`Synchronized ${compareLayer} map view`}
            />
          </div>
        </div>
      )}

      {compareMode === "swipe" && (
        <div className="relative h-[480px] w-full overflow-hidden rounded-atlas sm:h-[560px]">
          <div className="absolute inset-0">
            <AtlasMap
              sceneId={sceneId}
              tileMetadata={tileMetadata}
              layer={compareLayer}
              footprintGeojson={footprintGeojson}
              aoiBbox={aoiBbox}
              selectedPixel={selectedPixel}
              onPixelClick={onPixelClick}
              drawAoiMode={drawAoiMode}
              onToggleDrawAoi={onToggleDrawAoi}
              onAoiDrawn={onAoiDrawn}
              onLocationSelect={onLocationSelect}
              loadingOverlay={loadingOverlay}
              viewport={sharedViewport}
              onViewportChange={setSharedViewport}
              heightClass="h-[480px] sm:h-[560px]"
              ariaLabel={`Swipe base ${compareLayer} view`}
            />
          </div>
          <div
            className="pointer-events-none absolute inset-0"
            style={{ clipPath: `inset(0 ${100 - swipePct}% 0 0)` }}
          >
            <AtlasMap
              sceneId={sceneId}
              tileMetadata={tileMetadata}
              layer="rgb"
              footprintGeojson={footprintGeojson}
              aoiBbox={aoiBbox}
              selectedPixel={selectedPixel}
              viewport={sharedViewport}
              heightClass="h-[480px] sm:h-[560px]"
              interactive={false}
              compact
              ariaLabel="Swipe overlay RGB view"
            />
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-atlas-primary"
            style={{ left: `${swipePct}%` }}
          />
          <span className="pointer-events-none absolute left-3 top-3 rounded bg-atlas-surface/90 px-2 py-0.5 text-[11px] font-medium text-atlas-text">
            Real Photo
          </span>
          <span className="pointer-events-none absolute right-3 top-3 rounded bg-atlas-surface/90 px-2 py-0.5 text-[11px] font-medium text-atlas-text">
            {compareLayerLabel}
          </span>
        </div>
      )}
    </div>
  );
}
