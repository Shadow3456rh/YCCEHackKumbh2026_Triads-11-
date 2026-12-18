"use client";

import React, { useCallback, useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";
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
  const [superpixelMode, setSuperpixelMode] = useState<boolean>(false);
  const [swipePct, setSwipePct] = useState<number>(50);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [sharedViewport, setSharedViewport] = useState<ViewportState | null>(
    null,
  );
  const swipeContainerRef = useRef<HTMLDivElement | null>(null);

  const compareLayerLabel =
    TILE_LAYERS.find((item) => item.id === compareLayer)?.label ??
    compareLayer.toUpperCase();

  const updateSwipeFromClientX = useCallback((clientX: number) => {
    const el = swipeContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSwipePct(Math.max(4, Math.min(96, Number(pct.toFixed(1)))));
  }, []);

  const handleDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    updateSwipeFromClientX(e.clientX);
  };

  const handleDividerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    e.preventDefault();
    updateSwipeFromClientX(e.clientX);
  };

  const handleDividerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSwipePct((p) => Math.max(4, p - 4));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setSwipePct((p) => Math.min(96, p + 4));
    } else if (e.key === "Home") {
      e.preventDefault();
      setSwipePct(4);
    } else if (e.key === "End") {
      e.preventDefault();
      setSwipePct(96);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Map comparison mode"
          className="inline-flex rounded-full border border-atlas-border bg-atlas-skySoft p-1 text-xs"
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
                className={`rounded-full px-3 py-1 font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas-primary ${
                  active
                    ? "bg-atlas-primary text-white shadow-sm"
                    : "text-atlas-muted hover:text-atlas-text"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {sceneId && tileMetadata && compareMode !== "single" && (
          <button
            type="button"
            aria-pressed={superpixelMode}
            onClick={() => setSuperpixelMode((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              superpixelMode
                ? "border-atlas-primary bg-atlas-primary text-white shadow-sm"
                : "border-atlas-border bg-white text-atlas-muted hover:border-atlas-primary/50 hover:text-atlas-primary"
            }`}
            title="Toggle SLIC superpixel segmentation filter on the classified map"
          >
            <span>
              {superpixelMode ? "Superpixels: On" : "Superpixels: Off"}
            </span>
          </button>
        )}

        {compareMode === "swipe" && (
          <span className="text-[11px] text-atlas-muted">
            Drag the center handle left or right to compare{" "}
            <span className="tabular-mono font-medium text-atlas-text">
              {Math.round(swipePct)}%
            </span>
          </span>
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
          superpixelMode={superpixelMode}
          onToggleSuperpixel={() => setSuperpixelMode((prev) => !prev)}
          loadingOverlay={loadingOverlay}
          heightClass="h-[480px] sm:h-[560px]"
          ariaLabel={`Map showing ${compareLayer} layer`}
        />
      )}

      {compareMode === "split" && (
        <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-1 text-[11px]">
              <span className="font-semibold text-atlas-text">Real Photo</span>
              <span className="text-atlas-muted">Synced</span>
            </div>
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
              compact
              hideFooter
              viewport={sharedViewport}
              onViewportChange={setSharedViewport}
              heightClass="h-[420px] sm:h-[480px]"
              ariaLabel="Synchronized RGB map view"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-1 text-[11px]">
              <span className="font-semibold text-atlas-text">
                {compareLayerLabel}
              </span>
              <span className="text-atlas-muted">Synced</span>
            </div>
            <AtlasMap
              sceneId={sceneId}
              tileMetadata={tileMetadata}
              layer={compareLayer}
              superpixelMode={superpixelMode}
              footprintGeojson={footprintGeojson}
              aoiBbox={aoiBbox}
              selectedPixel={selectedPixel}
              onPixelClick={onPixelClick}
              drawAoiMode={drawAoiMode}
              onToggleDrawAoi={onToggleDrawAoi}
              onAoiDrawn={onAoiDrawn}
              compact
              hideFooter
              viewport={sharedViewport}
              onViewportChange={setSharedViewport}
              heightClass="h-[420px] sm:h-[480px]"
              ariaLabel={`Synchronized ${compareLayer} map view`}
            />
          </div>
        </div>
      )}

      {compareMode === "swipe" && (
        <div
          ref={swipeContainerRef}
          className={`relative h-[480px] w-full select-none overflow-hidden rounded-atlas border border-atlas-border sm:h-[560px] ${
            isDragging ? "cursor-ew-resize" : ""
          }`}
        >
          {/* Base Layer (Right side visible) */}
          <div className="absolute inset-0">
            <AtlasMap
              sceneId={sceneId}
              tileMetadata={tileMetadata}
              layer={compareLayer}
              superpixelMode={superpixelMode}
              footprintGeojson={footprintGeojson}
              aoiBbox={aoiBbox}
              selectedPixel={selectedPixel}
              onPixelClick={onPixelClick}
              drawAoiMode={drawAoiMode}
              onToggleDrawAoi={onToggleDrawAoi}
              onAoiDrawn={onAoiDrawn}
              onLocationSelect={onLocationSelect}
              loadingOverlay={loadingOverlay}
              compact
              hideFooter
              viewport={sharedViewport}
              onViewportChange={setSharedViewport}
              heightClass="h-[480px] sm:h-[560px]"
              ariaLabel={`Swipe base ${compareLayer} view`}
            />
          </div>

          {/* Clipped Overlay Layer (Left side visible) */}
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
              hideFooter
              ariaLabel="Swipe overlay RGB view"
            />
          </div>

          {/* On-line interactive drag divider + circular handle icon */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Drag to compare real photo and map layer"
            aria-valuemin={4}
            aria-valuemax={96}
            aria-valuenow={Math.round(swipePct)}
            onPointerDown={handleDividerPointerDown}
            onPointerMove={handleDividerPointerMove}
            onPointerUp={handleDividerPointerUp}
            onPointerCancel={handleDividerPointerUp}
            onKeyDown={handleDividerKeyDown}
            className="group absolute inset-y-0 z-20 flex w-10 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none"
            style={{ left: `${swipePct}%` }}
          >
            <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_6px_rgba(20,32,51,0.45)]" />
            <div
              className={`relative flex h-10 w-10 items-center justify-center rounded-full border-2 border-white bg-atlas-primary text-white shadow-lg transition-transform duration-150 group-hover:scale-110 group-focus-visible:ring-4 group-focus-visible:ring-atlas-primary/35 ${
                isDragging ? "scale-110" : ""
              }`}
            >
              <MoveHorizontal className="h-4 w-4" aria-hidden="true" />
            </div>
          </div>

          <span className="pointer-events-none absolute left-3 top-3 z-10 rounded-full bg-white/92 px-3 py-1 text-[11px] font-semibold text-atlas-text shadow-sm">
            Real Photo
          </span>
          <span className="pointer-events-none absolute right-3 top-3 z-10 rounded-full bg-white/92 px-3 py-1 text-[11px] font-semibold text-atlas-text shadow-sm">
            {compareLayerLabel}
          </span>
        </div>
      )}
    </div>
  );
}
