"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type maplibregl from "maplibre-gl";
import { API_BASE } from "@/lib/api/client";
import type { SceneTileMetadataResponse, TileLayerType } from "@/lib/api/types";
import type { PixelCoordinate } from "@/lib/state/atlas-context";

export interface ViewportState {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}

interface AtlasMapProps {
  sceneId: string | null;
  tileMetadata: SceneTileMetadataResponse | null;
  layer: TileLayerType;
  footprintGeojson?: Record<string, unknown> | null;
  aoiBbox?: [number, number, number, number] | null;
  selectedPixel?: PixelCoordinate | null;
  onPixelClick?: (lon: number, lat: number, clickTs: number) => void;
  viewport?: ViewportState | null;
  onViewportChange?: (vp: ViewportState) => void;
  heightClass?: string;
  interactive?: boolean;
  ariaLabel?: string;
}

const OFFLINE_MAP_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [
    {
      id: "atlas-canvas-background",
      type: "background" as const,
      paint: {
        "background-color": "#E8EEF5",
      },
    },
  ],
};

function bboxToGeoJson(bbox: [number, number, number, number]) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return {
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "Polygon" as const,
      coordinates: [
        [
          [minLon, minLat],
          [maxLon, minLat],
          [maxLon, maxLat],
          [minLon, maxLat],
          [minLon, minLat],
        ],
      ],
    },
  };
}

function lonLatToTileFraction(lon: number, lat: number, zoom: number) {
  const n = 2 ** zoom;
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
    n;
  return { x, y };
}

function tileFractionToLonLat(tx: number, ty: number, zoom: number) {
  const n = 2 ** zoom;
  const lon = (tx / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
  const lat = (latRad * 180) / Math.PI;
  return { lon, lat };
}

/**
 * Software-raster tile grid fallback when headless browsers disallow WebGL context creation.
 * Renders the genuine WebMercator PNG tiles from FastAPI with exact slippy-tile click projection.
 */
function RasterTileFallback({
  sceneId,
  tileMetadata,
  layer,
  selectedPixel,
  onPixelClick,
  heightClass,
  ariaLabel,
}: {
  sceneId: string | null;
  tileMetadata: SceneTileMetadataResponse | null;
  layer: TileLayerType;
  selectedPixel?: PixelCoordinate | null;
  onPixelClick?: (lon: number, lat: number, clickTs: number) => void;
  heightClass: string;
  ariaLabel: string;
}) {
  const fallbackGrid = useMemo(() => {
    if (!sceneId || !tileMetadata) return null;
    const [minLon, minLat, maxLon, maxLat] = tileMetadata.bbox_wgs84;
    const zoom = Math.min(tileMetadata.max_zoom, Math.max(tileMetadata.min_zoom, 12));
    const topLeft = lonLatToTileFraction(minLon, maxLat, zoom);
    const bottomRight = lonLatToTileFraction(maxLon, minLat, zoom);
    const xStart = Math.floor(topLeft.x);
    const xEnd = Math.floor(bottomRight.x);
    const yStart = Math.floor(topLeft.y);
    const yEnd = Math.floor(bottomRight.y);

    const cols = Math.max(1, xEnd - xStart + 1);
    const rows = Math.max(1, yEnd - yStart + 1);
    const tiles: Array<{ x: number; y: number; z: number; src: string }> = [];
    for (let ty = yStart; ty <= yEnd; ty++) {
      for (let tx = xStart; tx <= xEnd; tx++) {
        tiles.push({
          x: tx,
          y: ty,
          z: zoom,
          src: `${API_BASE}/api/v1/tiles/${encodeURIComponent(sceneId)}/${layer}/${zoom}/${tx}/${ty}.png`,
        });
      }
    }
    return { zoom, xStart, yStart, cols, rows, tiles };
  }, [sceneId, tileMetadata, layer]);

  const handleFallbackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onPixelClick || !fallbackGrid) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    const tx = fallbackGrid.xStart + relX * fallbackGrid.cols;
    const ty = fallbackGrid.yStart + relY * fallbackGrid.rows;
    const { lon, lat } = tileFractionToLonLat(tx, ty, fallbackGrid.zoom);
    onPixelClick(lon, lat, performance.now());
  };

  const markerStyle = useMemo(() => {
    if (!selectedPixel || !fallbackGrid) return null;
    const frac = lonLatToTileFraction(
      selectedPixel.lon,
      selectedPixel.lat,
      fallbackGrid.zoom,
    );
    const leftPct = ((frac.x - fallbackGrid.xStart) / fallbackGrid.cols) * 100;
    const topPct = ((frac.y - fallbackGrid.yStart) / fallbackGrid.rows) * 100;
    if (leftPct < 0 || leftPct > 100 || topPct < 0 || topPct > 100) {
      return null;
    }
    return { left: `${leftPct}%`, top: `${topPct}%` };
  }, [selectedPixel, fallbackGrid]);

  return (
    <div
      data-testid="atlas-map-surface"
      data-render-mode="tile-fallback"
      aria-label={ariaLabel}
      onClick={handleFallbackClick}
      className={`relative flex w-full cursor-crosshair items-center justify-center overflow-hidden rounded-lg border border-atlas-border bg-[#E8EEF5] ${heightClass}`}
    >
      {fallbackGrid ? (
        <div
          className="relative grid h-full w-full"
          style={{
            gridTemplateColumns: `repeat(${fallbackGrid.cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${fallbackGrid.rows}, minmax(0, 1fr))`,
          }}
        >
          {fallbackGrid.tiles.map((tile) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${tile.z}-${tile.x}-${tile.y}-${layer}`}
              src={tile.src}
              alt={`Tile ${tile.z}/${tile.x}/${tile.y}`}
              draggable={false}
              className="h-full w-full select-none object-fill"
            />
          ))}
          {markerStyle && (
            <span
              aria-label="Selected pixel marker"
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-atlas-primary shadow"
              style={markerStyle}
            />
          )}
        </div>
      ) : (
        <div className="p-4 text-center text-xs text-atlas-muted">
          No prepared scene tiles loaded yet.
        </div>
      )}
    </div>
  );
}

export function AtlasMap({
  sceneId,
  tileMetadata,
  layer,
  footprintGeojson,
  aoiBbox,
  selectedPixel,
  onPixelClick,
  viewport,
  onViewportChange,
  heightClass = "h-[380px] sm:h-[440px]",
  interactive = true,
  ariaLabel = "Geospatial satellite map",
}: AtlasMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const isExternalSyncRef = useRef(false);
  const lastFittedSceneRef = useRef<string | null>(null);

  const onPixelClickRef = useRef(onPixelClick);
  onPixelClickRef.current = onPixelClick;

  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || webglFailed) return;

    let cancelled = false;
    let instance: maplibregl.Map | null = null;

    void import("maplibre-gl")
      .then((mod) => {
        if (cancelled || !container) return;
        const maplibre = mod.default;

        const defaultCenter: [number, number] = tileMetadata
          ? [
              (tileMetadata.bbox_wgs84[0] + tileMetadata.bbox_wgs84[2]) / 2,
              (tileMetadata.bbox_wgs84[1] + tileMetadata.bbox_wgs84[3]) / 2,
            ]
          : [78.9, 21.0];

        instance = new maplibre.Map({
          container,
          style: OFFLINE_MAP_STYLE,
          center: defaultCenter,
          zoom: tileMetadata ? 10 : 5,
          interactive,
          attributionControl: false,
          preserveDrawingBuffer: true,
        });

        instance.addControl(
          new maplibre.NavigationControl({ showCompass: false }),
          "top-right",
        );

        instance.on("load", () => {
          if (cancelled || !instance) return;
          setMapReady(true);
        });

        instance.on("error", (ev) => {
          const msg = String(ev?.error?.message ?? "");
          if (msg.toLowerCase().includes("webgl")) {
            setWebglFailed(true);
          }
        });

        instance.on("click", (ev) => {
          if (!onPixelClickRef.current) return;
          onPixelClickRef.current(
            ev.lngLat.lng,
            ev.lngLat.lat,
            performance.now(),
          );
        });

        instance.on("move", () => {
          if (isExternalSyncRef.current || !instance) return;
          const cb = onViewportChangeRef.current;
          if (!cb) return;
          const c = instance.getCenter();
          cb({
            center: [c.lng, c.lat],
            zoom: instance.getZoom(),
            bearing: instance.getBearing(),
            pitch: instance.getPitch(),
          });
        });

        mapRef.current = instance;
      })
      .catch(() => {
        if (!cancelled) {
          setWebglFailed(true);
        }
      });

    return () => {
      cancelled = true;
      setMapReady(false);
      if (instance) {
        instance.remove();
      }
      mapRef.current = null;
    };
    // Initialize MapLibre once per mount; scene/layer/pixel updates mutate sources cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglFailed, interactive]);

  // Update raster tile source when sceneId, tileMetadata, or layer changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const sourceId = "spectraearth-raster-source";
    const layerId = "spectraearth-raster-layer";

    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }
    if (map.getSource(sourceId)) {
      map.removeSource(sourceId);
    }

    if (!sceneId || !tileMetadata) {
      return;
    }

    const origin =
      typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:3000";
    const template = `${origin}${API_BASE}/api/v1/tiles/${encodeURIComponent(sceneId)}/${layer}/{z}/{x}/{y}.png`;

    map.addSource(sourceId, {
      type: "raster",
      tiles: [template],
      tileSize: tileMetadata.tile_size,
      minzoom: tileMetadata.min_zoom,
      maxzoom: tileMetadata.max_zoom,
      bounds: tileMetadata.bbox_wgs84,
    });

    map.addLayer({
      id: layerId,
      type: "raster",
      source: sourceId,
      paint: {
        "raster-opacity": 0.96,
        "raster-resampling": layer === "rgb" ? "linear" : "nearest",
      },
    });

    if (lastFittedSceneRef.current !== sceneId && !viewport) {
      lastFittedSceneRef.current = sceneId;
      map.fitBounds(
        [
          [tileMetadata.bbox_wgs84[0], tileMetadata.bbox_wgs84[1]],
          [tileMetadata.bbox_wgs84[2], tileMetadata.bbox_wgs84[3]],
        ],
        { padding: 28, duration: 0, maxZoom: 14 },
      );
    }
  }, [mapReady, sceneId, tileMetadata, layer, viewport]);

  // Update GeoJSON overlays (AOI, footprint, selected pixel marker)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const aoiSource = "atlas-aoi-source";
    const aoiLayer = "atlas-aoi-layer";
    const fpSource = "atlas-footprint-source";
    const fpLayer = "atlas-footprint-layer";
    const ptSource = "atlas-pixel-source";
    const ptLayer = "atlas-pixel-layer";

    const aoiData = aoiBbox
      ? bboxToGeoJson(aoiBbox)
      : { type: "FeatureCollection" as const, features: [] };
    if (!map.getSource(aoiSource)) {
      map.addSource(aoiSource, { type: "geojson", data: aoiData });
      map.addLayer({
        id: aoiLayer,
        type: "line",
        source: aoiSource,
        paint: {
          "line-color": "#526174",
          "line-width": 1.5,
          "line-dasharray": [4, 3],
        },
      });
    } else {
      const src = map.getSource(aoiSource) as maplibregl.GeoJSONSource;
      src.setData(aoiData);
    }

    const fpData = footprintGeojson
      ? {
          type: "Feature" as const,
          properties: {},
          geometry: footprintGeojson as unknown as GeoJSON.Geometry,
        }
      : { type: "FeatureCollection" as const, features: [] };

    if (!map.getSource(fpSource)) {
      map.addSource(fpSource, { type: "geojson", data: fpData });
      map.addLayer({
        id: fpLayer,
        type: "line",
        source: fpSource,
        paint: {
          "line-color": "#2457D6",
          "line-width": 1.8,
        },
      });
    } else {
      const src = map.getSource(fpSource) as maplibregl.GeoJSONSource;
      src.setData(fpData);
    }

    const ptData = selectedPixel
      ? {
          type: "Feature" as const,
          properties: {},
          geometry: {
            type: "Point" as const,
            coordinates: [selectedPixel.lon, selectedPixel.lat],
          },
        }
      : { type: "FeatureCollection" as const, features: [] };

    if (!map.getSource(ptSource)) {
      map.addSource(ptSource, { type: "geojson", data: ptData });
      map.addLayer({
        id: ptLayer,
        type: "circle",
        source: ptSource,
        paint: {
          "circle-radius": 6,
          "circle-color": "#2457D6",
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2,
        },
      });
    } else {
      const src = map.getSource(ptSource) as maplibregl.GeoJSONSource;
      src.setData(ptData);
    }
  }, [mapReady, aoiBbox, footprintGeojson, selectedPixel]);

  // Synchronize external viewport updates in comparison modes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !viewport) return;

    const currentCenter = map.getCenter();
    const diff =
      Math.abs(currentCenter.lng - viewport.center[0]) +
      Math.abs(currentCenter.lat - viewport.center[1]) +
      Math.abs(map.getZoom() - viewport.zoom);
    if (diff < 1e-5) return;

    isExternalSyncRef.current = true;
    map.jumpTo({
      center: viewport.center,
      zoom: viewport.zoom,
      bearing: viewport.bearing,
      pitch: viewport.pitch,
    });
    isExternalSyncRef.current = false;
  }, [mapReady, viewport]);

  if (webglFailed) {
    return (
      <RasterTileFallback
        sceneId={sceneId}
        tileMetadata={tileMetadata}
        layer={layer}
        selectedPixel={selectedPixel}
        onPixelClick={onPixelClick}
        heightClass={heightClass}
        ariaLabel={ariaLabel}
      />
    );
  }

  return (
    <div
      data-testid="atlas-map-surface"
      data-render-mode="maplibre-webgl"
      aria-label={ariaLabel}
      className={`relative w-full overflow-hidden rounded-lg border border-atlas-border bg-[#E8EEF5] ${heightClass}`}
    >
      <div
        ref={containerRef}
        className="h-full w-full"
        style={{ cursor: onPixelClick ? "crosshair" : "grab" }}
      />
      {!sceneId && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <div className="rounded-lg border border-atlas-border bg-atlas-surface/95 px-4 py-2.5 text-center text-xs text-atlas-muted shadow-sm">
            No scene loaded. Select a registered scene or discover imagery in
            Data Explorer.
          </div>
        </div>
      )}
    </div>
  );
}
