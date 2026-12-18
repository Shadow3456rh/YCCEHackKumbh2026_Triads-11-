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
  drawAoiMode?: boolean;
  onToggleDrawAoi?: () => void;
  onAoiDrawn?: (bbox: [number, number, number, number]) => void;
  viewport?: ViewportState | null;
  onViewportChange?: (vp: ViewportState) => void;
  heightClass?: string;
  interactive?: boolean;
  ariaLabel?: string;
}

const REFERENCE_BASEMAP_URL =
  process.env.NEXT_PUBLIC_BASEMAP_TILE_URL ||
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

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

function normalizeDrawnBbox(
  a: [number, number],
  b: [number, number],
): [number, number, number, number] {
  const minLon = Math.max(-180, Math.min(a[0], b[0]));
  const minLat = Math.max(-85, Math.min(a[1], b[1]));
  const maxLon = Math.min(180, Math.max(a[0], b[0]));
  const maxLat = Math.min(85, Math.max(a[1], b[1]));
  // Keep drawn AOI inside the backend 5.0 degree max resource window.
  const clampedMaxLon = Math.min(maxLon, minLon + 4.9);
  const clampedMaxLat = Math.min(maxLat, minLat + 4.9);
  return [
    Number(minLon.toFixed(4)),
    Number(minLat.toFixed(4)),
    Number(Math.max(clampedMaxLon, minLon + 0.01).toFixed(4)),
    Number(Math.max(clampedMaxLat, minLat + 0.01).toFixed(4)),
  ];
}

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
  drawAoiMode = false,
  onToggleDrawAoi,
  onAoiDrawn,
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
  const [showBasemap, setShowBasemap] = useState(true);
  const [drawAnchor, setDrawAnchor] = useState<[number, number] | null>(null);
  const [drawHover, setDrawHover] = useState<[number, number] | null>(null);
  const [cursorCoords, setCursorCoords] = useState<[number, number] | null>(null);
  const isExternalSyncRef = useRef(false);
  const lastFittedSceneRef = useRef<string | null>(null);
  const lastFittedAoiRef = useRef<string | null>(null);

  const onPixelClickRef = useRef(onPixelClick);
  onPixelClickRef.current = onPixelClick;

  const drawAoiModeRef = useRef(drawAoiMode);
  drawAoiModeRef.current = drawAoiMode;

  const drawAnchorRef = useRef(drawAnchor);
  drawAnchorRef.current = drawAnchor;

  const onAoiDrawnRef = useRef(onAoiDrawn);
  onAoiDrawnRef.current = onAoiDrawn;

  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  useEffect(() => {
    if (!drawAoiMode) {
      setDrawAnchor(null);
      setDrawHover(null);
    }
  }, [drawAoiMode]);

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
          : aoiBbox
            ? [(aoiBbox[0] + aoiBbox[2]) / 2, (aoiBbox[1] + aoiBbox[3]) / 2]
            : [78.96, 21.15];

        instance = new maplibre.Map({
          container,
          style: OFFLINE_MAP_STYLE,
          center: defaultCenter,
          zoom: tileMetadata ? 10 : aoiBbox ? 9 : 4.3,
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

        instance.on("mousemove", (ev) => {
          setCursorCoords([ev.lngLat.lng, ev.lngLat.lat]);
          if (!drawAoiModeRef.current || !drawAnchorRef.current) return;
          setDrawHover([ev.lngLat.lng, ev.lngLat.lat]);
        });

        instance.on("click", (ev) => {
          if (drawAoiModeRef.current) {
            const pt: [number, number] = [ev.lngLat.lng, ev.lngLat.lat];
            const anchor = drawAnchorRef.current;
            if (!anchor) {
              setDrawAnchor(pt);
              setDrawHover(pt);
            } else {
              const drawn = normalizeDrawnBbox(anchor, pt);
              setDrawAnchor(null);
              setDrawHover(null);
              onAoiDrawnRef.current?.(drawn);
            }
            return;
          }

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

  // Toggle optional neutral reference basemap underneath satellite overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const baseSource = "atlas-reference-basemap-source";
    const baseLayer = "atlas-reference-basemap-layer";

    if (!showBasemap) {
      if (map.getLayer(baseLayer)) map.removeLayer(baseLayer);
      if (map.getSource(baseSource)) map.removeSource(baseSource);
      return;
    }

    if (!map.getSource(baseSource)) {
      map.addSource(baseSource, {
        type: "raster",
        tiles: [REFERENCE_BASEMAP_URL],
        tileSize: 256,
        maxzoom: 19,
      });
    }

    if (!map.getLayer(baseLayer)) {
      const firstNonBgLayer = map.getLayer("spectraearth-raster-layer")
        ? "spectraearth-raster-layer"
        : map.getLayer("atlas-aoi-layer")
          ? "atlas-aoi-layer"
          : undefined;

      map.addLayer(
        {
          id: baseLayer,
          type: "raster",
          source: baseSource,
          paint: {
            "raster-opacity": 0.65,
            "raster-saturation": -0.75,
          },
        },
        firstNonBgLayer,
      );
    }
  }, [mapReady, showBasemap]);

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

    if (!sceneId || !tileMetadata || tileMetadata.scene_id !== sceneId) {
      lastFittedSceneRef.current = null;
      return;
    }

    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://127.0.0.1:3000";
    const template = `${origin}${API_BASE}/api/v1/tiles/${encodeURIComponent(sceneId)}/${layer}/{z}/{x}/{y}.png`;

    map.addSource(sourceId, {
      type: "raster",
      tiles: [template],
      tileSize: tileMetadata.tile_size,
      minzoom: tileMetadata.min_zoom,
      maxzoom: tileMetadata.max_zoom,
      bounds: tileMetadata.bbox_wgs84,
    });

    const beforeLayer = map.getLayer("atlas-aoi-layer")
      ? "atlas-aoi-layer"
      : undefined;

    map.addLayer(
      {
        id: layerId,
        type: "raster",
        source: sourceId,
        paint: {
          "raster-opacity": 0.96,
          "raster-resampling": layer === "rgb" ? "linear" : "nearest",
        },
      },
      beforeLayer,
    );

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

  // Update GeoJSON overlays (AOI, footprint, interactive draw preview, selected pixel marker)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const aoiSource = "atlas-aoi-source";
    const aoiFillLayer = "atlas-aoi-fill-layer";
    const aoiLayer = "atlas-aoi-layer";
    const drawSource = "atlas-aoi-draw-source";
    const drawFillLayer = "atlas-aoi-draw-fill-layer";
    const drawLayer = "atlas-aoi-draw-layer";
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
        id: aoiFillLayer,
        type: "fill",
        source: aoiSource,
        paint: {
          "fill-color": "#2457D6",
          "fill-opacity": 0.08,
        },
      });
      map.addLayer({
        id: aoiLayer,
        type: "line",
        source: aoiSource,
        paint: {
          "line-color": "#2457D6",
          "line-width": 1.6,
          "line-dasharray": [4, 3],
        },
      });
    } else {
      const src = map.getSource(aoiSource) as maplibregl.GeoJSONSource;
      src.setData(aoiData);
    }

    if (!sceneId && aoiBbox) {
      const aoiKey = aoiBbox.join(",");
      if (lastFittedAoiRef.current !== aoiKey) {
        lastFittedAoiRef.current = aoiKey;
        map.fitBounds(
          [
            [aoiBbox[0], aoiBbox[1]],
            [aoiBbox[2], aoiBbox[3]],
          ],
          { padding: 48, duration: 250, maxZoom: 11 },
        );
      }
    }

    const previewBbox =
      drawAnchor && drawHover ? normalizeDrawnBbox(drawAnchor, drawHover) : null;
    const drawData = previewBbox
      ? bboxToGeoJson(previewBbox)
      : { type: "FeatureCollection" as const, features: [] };
    if (!map.getSource(drawSource)) {
      map.addSource(drawSource, { type: "geojson", data: drawData });
      map.addLayer({
        id: drawFillLayer,
        type: "fill",
        source: drawSource,
        paint: {
          "fill-color": "#2457D6",
          "fill-opacity": 0.14,
        },
      });
      map.addLayer({
        id: drawLayer,
        type: "line",
        source: drawSource,
        paint: {
          "line-color": "#2457D6",
          "line-width": 2,
          "line-dasharray": [3, 2],
        },
      });
    } else {
      const src = map.getSource(drawSource) as maplibregl.GeoJSONSource;
      src.setData(drawData);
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
  }, [mapReady, aoiBbox, footprintGeojson, selectedPixel, drawAnchor, drawHover]);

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
        style={{
          cursor: drawAoiMode || onPixelClick ? "crosshair" : "grab",
        }}
      />

      {/* Top-left interactive area select / draw prompt */}
      <div className="pointer-events-auto absolute left-2.5 top-2.5 z-10 flex flex-wrap items-center gap-2">
        {onToggleDrawAoi && (
          <button
            type="button"
            onClick={onToggleDrawAoi}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium shadow-sm ${
              drawAoiMode
                ? "border-atlas-primary bg-atlas-primary text-white"
                : "border-atlas-border bg-atlas-surface/95 text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
            }`}
          >
            {drawAoiMode ? "Cancel Area Select" : "Select Area on Map"}
          </button>
        )}
        {drawAoiMode && (
          <span className="rounded border border-atlas-primary bg-atlas-surface/95 px-2.5 py-1 text-[11px] font-medium text-atlas-primary shadow-sm">
            {drawAnchor
              ? "Click 2nd corner to finish box"
              : "Click 1st corner anywhere on map"}
          </span>
        )}
      </div>

      {/* Bottom-left basemap toggle */}
      <div className="pointer-events-auto absolute bottom-2.5 left-2.5 z-10 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setShowBasemap((v) => !v)}
          className="rounded border border-atlas-border bg-atlas-surface/95 px-2 py-1 text-[11px] font-medium text-atlas-text shadow-sm hover:border-atlas-primary/50"
        >
          Basemap: {showBasemap ? "On" : "Off"}
        </button>
        {showBasemap && (
          <span className="rounded border border-atlas-border bg-atlas-surface/90 px-2 py-1 text-[10px] text-atlas-muted">
            Reference context only
          </span>
        )}
      </div>

      {/* Bottom-right live coordinates */}
      {cursorCoords && (
        <div className="pointer-events-none absolute bottom-2.5 right-2.5 z-10 rounded border border-atlas-border bg-atlas-surface/95 px-2 py-0.5 text-[10px] text-atlas-text shadow-sm">
          <span className="tabular-mono">
            {cursorCoords[0].toFixed(4)}°E, {cursorCoords[1].toFixed(4)}°N
          </span>
        </div>
      )}

      {!sceneId && !drawAoiMode && !onToggleDrawAoi && (
        <div className="pointer-events-none absolute inset-x-4 top-3 flex justify-center">
          <div className="rounded-lg border border-atlas-border bg-atlas-surface/95 px-3 py-1.5 text-center text-xs text-atlas-muted shadow-sm">
            Pan/zoom India or choose a [Ready] scene to view orbital imagery.
          </div>
        </div>
      )}
    </div>
  );
}
