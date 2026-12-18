"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Crosshair,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-react";
import type maplibregl from "maplibre-gl";
import { API_BASE } from "@/lib/api/client";
import type { SceneTileMetadataResponse, TileLayerType } from "@/lib/api/types";
import {
  bboxAroundPoint,
  describeOfflineLocation,
  formatCoordinates,
  reverseGeocodeLocation,
  searchPlaces,
  type PlaceMatch,
  type SelectedLocationInfo,
} from "@/lib/geo/location";
import { useEstimatedProgress } from "@/lib/performance/use-estimated-progress";
import type { PixelCoordinate } from "@/lib/state/atlas-context";

export interface ViewportState {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}

export type BasemapStyleId = "satellite" | "topo" | "streets" | "offline";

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
  onLocationSelect?: (location: SelectedLocationInfo) => void;
  viewport?: ViewportState | null;
  onViewportChange?: (vp: ViewportState) => void;
  heightClass?: string;
  interactive?: boolean;
  compact?: boolean;
  loadingOverlay?: boolean;
  ariaLabel?: string;
}

interface UserLocationMarker {
  lon: number;
  lat: number;
  accuracyMeters?: number;
  label: string;
}

const REFERENCE_BASEMAP_URL =
  process.env.NEXT_PUBLIC_BASEMAP_TILE_URL ||
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const ESRI_SATELLITE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const ESRI_LABELS_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";

const ESRI_TOPO_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}";

const BASEMAP_OPTIONS: ReadonlyArray<{ id: BasemapStyleId; label: string }> = [
  { id: "satellite", label: "Satellite" },
  { id: "topo", label: "Terrain" },
  { id: "streets", label: "Streets" },
  { id: "offline", label: "Offline" },
];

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

function createCircleGeoJson(
  lon: number,
  lat: number,
  radiusMeters: number,
  steps = 48,
) {
  const clampedRadius = Math.min(Math.max(radiusMeters, 15), 25000);
  const latRad = (lat * Math.PI) / 180;
  const degLat = clampedRadius / 111320;
  const degLon = clampedRadius / (111320 * Math.max(0.2, Math.cos(latRad)));
  const ring: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    ring.push([
      lon + degLon * Math.cos(theta),
      lat + degLat * Math.sin(theta),
    ]);
  }
  return {
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "Polygon" as const,
      coordinates: [ring],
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
  onLocationSelect,
  viewport,
  onViewportChange,
  heightClass = "h-[440px] sm:h-[520px]",
  interactive = true,
  compact = false,
  loadingOverlay = false,
  ariaLabel = "Geospatial satellite map",
}: AtlasMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [mapTilesLoading, setMapTilesLoading] = useState(false);
  const tileLoadTimerRef = useRef<number | null>(null);
  const [basemap, setBasemap] = useState<BasemapStyleId>("satellite");
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.88);
  const [is3D, setIs3D] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [drawAnchor, setDrawAnchor] = useState<[number, number] | null>(null);
  const [drawHover, setDrawHover] = useState<[number, number] | null>(null);
  const [cursorCoords, setCursorCoords] = useState<[number, number] | null>(null);
  const [centerCoords, setCenterCoords] = useState<[number, number]>([78.96, 21.15]);
  const [zoomLevel, setZoomLevel] = useState<number>(4.5);
  const [resolvedLocation, setResolvedLocation] = useState<string>(
    "Central India",
  );

  // Real-time search & GPS geolocation states
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PlaceMatch[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<UserLocationMarker | null>(
    null,
  );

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

  const onLocationSelectRef = useRef(onLocationSelect);
  onLocationSelectRef.current = onLocationSelect;

  useEffect(() => {
    if (!drawAoiMode) {
      setDrawAnchor(null);
      setDrawHover(null);
    }
  }, [drawAoiMode]);

  // Escape exits fullscreen mode
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  // Resize MapLibre smoothly when fullscreen toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || typeof map.resize !== "function") return;
    const id = window.requestAnimationFrame(() => {
      map.resize();
    });
    return () => window.cancelAnimationFrame(id);
  }, [isFullscreen, mapReady]);

  // Initialize MapLibre once per mount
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

        const initialZoom = tileMetadata ? 11 : aoiBbox ? 10 : 4.5;
        setCenterCoords(defaultCenter);
        setZoomLevel(initialZoom);

        instance = new maplibre.Map({
          container,
          style: OFFLINE_MAP_STYLE,
          center: defaultCenter,
          zoom: initialZoom,
          interactive,
          attributionControl: false,
          preserveDrawingBuffer: true,
        });

        if (interactive && !compact) {
          instance.addControl(
            new maplibre.NavigationControl({
              showCompass: true,
              showZoom: true,
              visualizePitch: true,
            }),
            "top-right",
          );
          if (maplibre.ScaleControl) {
            instance.addControl(
              new maplibre.ScaleControl({ maxWidth: 110, unit: "metric" }),
              "bottom-right",
            );
          }
        }

        instance.on("load", () => {
          if (cancelled || !instance) return;
          setMapReady(true);
        });

        instance.on("dataloading", () => {
          if (cancelled) return;
          if (tileLoadTimerRef.current !== null) return;
          tileLoadTimerRef.current = window.setTimeout(() => {
            tileLoadTimerRef.current = null;
            if (!cancelled) setMapTilesLoading(true);
          }, 150);
        });

        instance.on("idle", () => {
          if (tileLoadTimerRef.current !== null) {
            window.clearTimeout(tileLoadTimerRef.current);
            tileLoadTimerRef.current = null;
          }
          if (!cancelled) setMapTilesLoading(false);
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
          if (!instance || typeof instance.getCenter !== "function") return;
          const c = instance.getCenter();
          const z =
            typeof instance.getZoom === "function" ? instance.getZoom() : 10;
          setCenterCoords([c.lng, c.lat]);
          setZoomLevel(z);

          if (isExternalSyncRef.current) return;
          const cb = onViewportChangeRef.current;
          if (!cb) return;
          cb({
            center: [c.lng, c.lat],
            zoom: z,
            bearing:
              typeof instance.getBearing === "function"
                ? instance.getBearing()
                : 0,
            pitch:
              typeof instance.getPitch === "function"
                ? instance.getPitch()
                : 0,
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
      setMapTilesLoading(false);
      if (tileLoadTimerRef.current !== null) {
        window.clearTimeout(tileLoadTimerRef.current);
        tileLoadTimerRef.current = null;
      }
      if (instance) {
        instance.remove();
      }
      mapRef.current = null;
    };
    // Initialize MapLibre once per mount; scene/layer/pixel updates mutate sources cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglFailed, interactive, compact]);

  // Resolve human-readable place name for active coordinate / map center
  const activeLocationTarget = useMemo<[number, number]>(() => {
    if (selectedPixel) return [selectedPixel.lon, selectedPixel.lat];
    if (userLocation) return [userLocation.lon, userLocation.lat];
    return centerCoords;
  }, [selectedPixel, userLocation, centerCoords]);

  useEffect(() => {
    const [lon, lat] = activeLocationTarget;
    setResolvedLocation(describeOfflineLocation(lon, lat));
    if (compact || basemap === "offline") return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void reverseGeocodeLocation(lon, lat, controller.signal, true).then(
        (name) => {
          if (!controller.signal.aborted && name) {
            setResolvedLocation(name);
          }
        },
      );
    }, 350);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [activeLocationTarget, basemap, compact]);

  // Debounced place search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchingPlaces(false);
      return;
    }

    const controller = new AbortController();
    setSearchingPlaces(true);
    const timer = window.setTimeout(() => {
      void searchPlaces(q, controller.signal, basemap !== "offline").then(
        (matches) => {
          if (!controller.signal.aborted) {
            setSearchResults(matches);
            setSearchingPlaces(false);
          }
        },
      );
    }, 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchQuery, basemap]);

  // Manage realistic basemap & reference place labels underneath scientific overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || typeof map.getSource !== "function") return;

    const baseSource = "atlas-reference-basemap-source";
    const baseLayer = "atlas-reference-basemap-layer";
    const labelsSource = "atlas-basemap-labels-source";
    const labelsLayer = "atlas-basemap-labels-layer";

    if (map.getLayer(labelsLayer)) map.removeLayer(labelsLayer);
    if (map.getSource(labelsSource)) map.removeSource(labelsSource);
    if (map.getLayer(baseLayer)) map.removeLayer(baseLayer);
    if (map.getSource(baseSource)) map.removeSource(baseSource);

    if (basemap === "offline") {
      return;
    }

    const tileUrl =
      basemap === "satellite"
        ? ESRI_SATELLITE_URL
        : basemap === "topo"
          ? ESRI_TOPO_URL
          : REFERENCE_BASEMAP_URL;

    const beforeLayer = map.getLayer("spectraearth-raster-layer")
      ? "spectraearth-raster-layer"
      : map.getLayer("atlas-aoi-fill-layer")
        ? "atlas-aoi-fill-layer"
        : map.getLayer("atlas-aoi-layer")
          ? "atlas-aoi-layer"
          : undefined;

    map.addSource(baseSource, {
      type: "raster",
      tiles: [tileUrl],
      tileSize: 256,
      maxzoom: 19,
    });

    map.addLayer(
      {
        id: baseLayer,
        type: "raster",
        source: baseSource,
        paint: {
          "raster-opacity": 1.0,
          "raster-saturation": 0,
        },
      },
      beforeLayer,
    );

    if (basemap === "satellite") {
      map.addSource(labelsSource, {
        type: "raster",
        tiles: [ESRI_LABELS_URL],
        tileSize: 256,
        maxzoom: 19,
      });
      map.addLayer(
        {
          id: labelsLayer,
          type: "raster",
          source: labelsSource,
          paint: {
            "raster-opacity": 0.92,
          },
        },
        beforeLayer,
      );
    }
  }, [mapReady, basemap]);

  // Update raster tile source when sceneId, tileMetadata, or layer changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || typeof map.getSource !== "function") return;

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

    const beforeLayer = map.getLayer("atlas-aoi-fill-layer")
      ? "atlas-aoi-fill-layer"
      : map.getLayer("atlas-aoi-layer")
        ? "atlas-aoi-layer"
        : undefined;

    map.addLayer(
      {
        id: layerId,
        type: "raster",
        source: sourceId,
        paint: {
          "raster-opacity": overlayOpacity,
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
        { padding: 36, duration: 350, maxZoom: 14 },
      );
    }
    // Opacity updates are handled cleanly in the dedicated effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, sceneId, tileMetadata, layer, viewport]);

  // Smoothly update scientific overlay opacity without rebuilding tile source
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !mapReady ||
      typeof map.getLayer !== "function" ||
      typeof map.setPaintProperty !== "function"
    ) {
      return;
    }
    if (map.getLayer("spectraearth-raster-layer")) {
      map.setPaintProperty(
        "spectraearth-raster-layer",
        "raster-opacity",
        overlayOpacity,
      );
    }
  }, [mapReady, overlayOpacity]);

  // Update GeoJSON overlays (AOI, footprint, interactive draw preview, user location, selected pixel marker)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || typeof map.getSource !== "function") return;

    const aoiSource = "atlas-aoi-source";
    const aoiFillLayer = "atlas-aoi-fill-layer";
    const aoiLayer = "atlas-aoi-layer";
    const drawSource = "atlas-aoi-draw-source";
    const drawFillLayer = "atlas-aoi-draw-fill-layer";
    const drawLayer = "atlas-aoi-draw-layer";
    const fpSource = "atlas-footprint-source";
    const fpLayer = "atlas-footprint-layer";
    const accSource = "atlas-user-accuracy-source";
    const accFillLayer = "atlas-user-accuracy-fill-layer";
    const accLineLayer = "atlas-user-accuracy-line-layer";
    const locSource = "atlas-user-location-source";
    const locLayer = "atlas-user-location-layer";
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
          "line-width": 1.8,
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
          { padding: 48, duration: 350, maxZoom: 12 },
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
          "line-width": 2,
        },
      });
    } else {
      const src = map.getSource(fpSource) as maplibregl.GeoJSONSource;
      src.setData(fpData);
    }

    const accData =
      userLocation && userLocation.accuracyMeters
        ? createCircleGeoJson(
            userLocation.lon,
            userLocation.lat,
            userLocation.accuracyMeters,
          )
        : { type: "FeatureCollection" as const, features: [] };
    if (!map.getSource(accSource)) {
      map.addSource(accSource, { type: "geojson", data: accData });
      map.addLayer({
        id: accFillLayer,
        type: "fill",
        source: accSource,
        paint: {
          "fill-color": "#2457D6",
          "fill-opacity": 0.12,
        },
      });
      map.addLayer({
        id: accLineLayer,
        type: "line",
        source: accSource,
        paint: {
          "line-color": "#2457D6",
          "line-width": 1.2,
          "line-opacity": 0.6,
        },
      });
    } else {
      const src = map.getSource(accSource) as maplibregl.GeoJSONSource;
      src.setData(accData);
    }

    const locData = userLocation
      ? {
          type: "Feature" as const,
          properties: {},
          geometry: {
            type: "Point" as const,
            coordinates: [userLocation.lon, userLocation.lat],
          },
        }
      : { type: "FeatureCollection" as const, features: [] };
    if (!map.getSource(locSource)) {
      map.addSource(locSource, { type: "geojson", data: locData });
      map.addLayer({
        id: locLayer,
        type: "circle",
        source: locSource,
        paint: {
          "circle-radius": 7,
          "circle-color": "#2457D6",
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2.5,
        },
      });
    } else {
      const src = map.getSource(locSource) as maplibregl.GeoJSONSource;
      src.setData(locData);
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
  }, [
    mapReady,
    sceneId,
    aoiBbox,
    footprintGeojson,
    selectedPixel,
    drawAnchor,
    drawHover,
    userLocation,
  ]);

  // Synchronize external viewport updates in comparison modes
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !mapReady ||
      !viewport ||
      typeof map.getCenter !== "function"
    ) {
      return;
    }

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

  const applyLocationSelection = useCallback(
    (
      lon: number,
      lat: number,
      label: string,
      stateName: string,
      bbox: [number, number, number, number],
      source: SelectedLocationInfo["source"],
      accuracyMeters?: number,
    ) => {
      setUserLocation({ lon, lat, accuracyMeters, label });
      setResolvedLocation(label);
      setLocationError(null);
      setSearchOpen(false);

      const map = mapRef.current;
      if (map && typeof map.flyTo === "function") {
        map.flyTo({
          center: [lon, lat],
          zoom: source === "gps" ? 13 : 12,
          duration: 750,
          essential: true,
        });
      }

      onLocationSelectRef.current?.({
        label,
        stateName,
        lon,
        lat,
        bbox,
        accuracyMeters,
        source,
      });
    },
    [],
  );

  const handleSelectPlaceMatch = (match: PlaceMatch) => {
    setSearchQuery(match.displayName);
    const isCoord = match.id.startsWith("coords-");
    applyLocationSelection(
      match.lon,
      match.lat,
      match.displayName,
      match.stateName,
      match.bbox,
      isCoord ? "coords" : "search",
    );
  };

  const handleLocateMe = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationError("Geolocation is unavailable in this browser.");
      return;
    }
    setLocatingGps(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lon = pos.coords.longitude;
        const lat = pos.coords.latitude;
        const accuracy = Math.round(pos.coords.accuracy);
        const bbox = bboxAroundPoint(lon, lat, 0.08);
        const fallbackLabel = describeOfflineLocation(lon, lat);

        applyLocationSelection(
          lon,
          lat,
          fallbackLabel,
          fallbackLabel,
          bbox,
          "gps",
          accuracy,
        );

        if (basemap !== "offline") {
          void reverseGeocodeLocation(lon, lat, undefined, true).then(
            (name) => {
              setUserLocation((prev) =>
                prev && Math.abs(prev.lon - lon) < 1e-4
                  ? { ...prev, label: name }
                  : prev,
              );
              setResolvedLocation(name);
              onLocationSelectRef.current?.({
                label: name,
                stateName: name,
                lon,
                lat,
                bbox,
                accuracyMeters: accuracy,
                source: "gps",
              });
            },
          );
        }
        setLocatingGps(false);
      },
      (err) => {
        setLocatingGps(false);
        setLocationError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission denied. Search a city or enter coordinates."
            : "Unable to acquire GPS fix. Search a place or enter lat, lon.",
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  };

  const handleFitBounds = () => {
    const map = mapRef.current;
    if (!map || typeof map.fitBounds !== "function") return;
    if (tileMetadata) {
      map.fitBounds(
        [
          [tileMetadata.bbox_wgs84[0], tileMetadata.bbox_wgs84[1]],
          [tileMetadata.bbox_wgs84[2], tileMetadata.bbox_wgs84[3]],
        ],
        { padding: 36, duration: 400, maxZoom: 14 },
      );
      return;
    }
    if (aoiBbox) {
      map.fitBounds(
        [
          [aoiBbox[0], aoiBbox[1]],
          [aoiBbox[2], aoiBbox[3]],
        ],
        { padding: 48, duration: 400, maxZoom: 12 },
      );
      return;
    }
    map.flyTo({ center: [78.96, 21.15], zoom: 4.5, duration: 400 });
  };

  const handleToggle3D = () => {
    const map = mapRef.current;
    const next = !is3D;
    setIs3D(next);
    if (map && typeof map.easeTo === "function") {
      map.easeTo({ pitch: next ? 45 : 0, duration: 350 });
    }
  };

  const activeMapLoading = !compact && (mapTilesLoading || loadingOverlay || locatingGps);
  const mapLoadEstimate = useEstimatedProgress({
    active: activeMapLoading,
    estimatedSeconds: locatingGps ? 4 : loadingOverlay ? 3 : 2.5,
  });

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

  const displayCoords = cursorCoords ?? centerCoords;

  return (
    <div
      data-testid="atlas-map-surface"
      data-render-mode="maplibre-webgl"
      aria-label={ariaLabel}
      className={
        isFullscreen
          ? "fixed inset-0 z-50 h-screen w-screen overflow-hidden bg-[#E8EEF5]"
          : `relative w-full overflow-hidden rounded-lg border border-atlas-border bg-[#E8EEF5] ${heightClass}`
      }
    >
      <div
        ref={containerRef}
        className="h-full w-full"
        style={{
          cursor: drawAoiMode || onPixelClick ? "crosshair" : "grab",
        }}
      />

      {activeMapLoading && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-12 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-atlas-border bg-atlas-surface/95 px-3 py-1 text-[11px] font-medium text-atlas-text shadow-sm backdrop-blur-sm sm:top-2.5"
        >
          <Loader2
            className="h-3.5 w-3.5 animate-spin text-atlas-primary"
            aria-hidden="true"
          />
          <span>
            {locatingGps
              ? "Locating GPS"
              : loadingOverlay
                ? "Preparing map layer"
                : "Loading map tiles"}
          </span>
          {mapLoadEstimate.formatted && (
            <span className="tabular-mono text-[10px] text-atlas-primary">
              {mapLoadEstimate.formatted}
            </span>
          )}
        </div>
      )}

      {!compact && interactive && (
        <>
          {/* Top-left real-time location search, GPS My Location, and AOI box select */}
          <div className="pointer-events-auto absolute left-2.5 top-2.5 z-10 flex max-w-[calc(100%-64px)] flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <div className="flex h-8 items-center gap-1.5 rounded-md border border-atlas-border bg-atlas-surface/95 px-2 shadow-sm backdrop-blur-sm focus-within:border-atlas-primary focus-within:ring-1 focus-within:ring-atlas-primary">
                  <Search
                    className="h-3.5 w-3.5 shrink-0 text-atlas-muted"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSearchOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setSearchOpen(false);
                      } else if (e.key === "Enter" && searchResults.length > 0) {
                        e.preventDefault();
                        handleSelectPlaceMatch(searchResults[0]);
                      }
                    }}
                    placeholder="Search place or lat, lon…"
                    aria-label="Search map location"
                    className="w-40 bg-transparent text-xs text-atlas-text placeholder:text-atlas-muted focus:outline-none sm:w-52"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear location search"
                      onClick={() => {
                        setSearchQuery("");
                        setSearchResults([]);
                        setSearchOpen(false);
                      }}
                      className="rounded p-0.5 text-atlas-muted hover:text-atlas-text"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {searchOpen &&
                  (searchingPlaces || searchResults.length > 0) && (
                    <ul
                      role="listbox"
                      aria-label="Location search results"
                      className="absolute left-0 top-9 z-30 max-h-56 w-72 overflow-y-auto rounded-md border border-atlas-border bg-atlas-surface p-1 text-xs shadow-md"
                    >
                      {searchingPlaces && searchResults.length === 0 ? (
                        <li className="px-2 py-1.5 text-atlas-muted">
                          Searching locations…
                        </li>
                      ) : (
                        searchResults.map((match) => (
                          <li key={match.id}>
                            <button
                              type="button"
                              onClick={() => handleSelectPlaceMatch(match)}
                              className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-atlas-bg"
                            >
                              <MapPin
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-atlas-primary"
                                aria-hidden="true"
                              />
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-atlas-text">
                                  {match.name}
                                </span>
                                <span className="block truncate text-[11px] text-atlas-muted">
                                  {match.displayName}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  )}
              </div>

              <button
                type="button"
                onClick={handleLocateMe}
                disabled={locatingGps}
                title="Jump to my real-time GPS location"
                aria-label="Use my real-time location"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-atlas-border bg-atlas-surface/95 px-2.5 text-[11px] font-medium text-atlas-text shadow-sm backdrop-blur-sm hover:border-atlas-primary/60 hover:text-atlas-primary disabled:opacity-60"
              >
                <LocateFixed
                  className={`h-3.5 w-3.5 text-atlas-primary ${
                    locatingGps ? "animate-pulse" : ""
                  }`}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">
                  {locatingGps ? "Locating…" : "My Location"}
                </span>
              </button>

              {onToggleDrawAoi && (
                <button
                  type="button"
                  onClick={onToggleDrawAoi}
                  className={`h-8 rounded-md border px-2.5 text-[11px] font-medium shadow-sm backdrop-blur-sm ${
                    drawAoiMode
                      ? "border-atlas-primary bg-atlas-primary text-white"
                      : "border-atlas-border bg-atlas-surface/95 text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
                  }`}
                >
                  {drawAoiMode ? "Cancel Area Select" : "Select Area on Map"}
                </button>
              )}
            </div>

            {drawAoiMode && (
              <span className="w-fit rounded border border-atlas-primary bg-atlas-surface/95 px-2.5 py-1 text-[11px] font-medium text-atlas-primary shadow-sm">
                {drawAnchor
                  ? "Click 2nd corner to finish box"
                  : "Click 1st corner anywhere on map"}
              </span>
            )}

            {locationError && (
              <div className="flex w-fit items-center gap-2 rounded border border-atlas-border bg-atlas-surface/95 px-2.5 py-1 text-[11px] text-atlas-text shadow-sm">
                <span>{locationError}</span>
                <button
                  type="button"
                  aria-label="Dismiss location notice"
                  onClick={() => setLocationError(null)}
                  className="text-atlas-muted hover:text-atlas-text"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* Right-side GIS quick controls below MapLibre NavigationControl */}
          <div className="pointer-events-auto absolute right-2.5 top-[106px] z-10 flex flex-col gap-1">
            <button
              type="button"
              onClick={handleFitBounds}
              title="Fit map to active scene or region"
              aria-label="Fit map to active scene or region"
              className="flex h-[29px] w-[29px] items-center justify-center rounded border border-atlas-border bg-atlas-surface/95 text-atlas-text shadow-sm hover:border-atlas-primary/60 hover:text-atlas-primary"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleToggle3D}
              aria-pressed={is3D}
              title={is3D ? "Switch to 2D top-down view" : "Tilt to 3D perspective"}
              aria-label="Toggle 3D map tilt"
              className={`flex h-[29px] w-[29px] items-center justify-center rounded border text-[10px] font-semibold shadow-sm ${
                is3D
                  ? "border-atlas-primary bg-atlas-primary text-white"
                  : "border-atlas-border bg-atlas-surface/95 text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
              }`}
            >
              {is3D ? "2D" : "3D"}
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? "Exit fullscreen map" : "Expand map fullscreen"}
              aria-label={
                isFullscreen ? "Exit fullscreen map" : "Expand map fullscreen"
              }
              className="flex h-[29px] w-[29px] items-center justify-center rounded border border-atlas-border bg-atlas-surface/95 text-atlas-text shadow-sm hover:border-atlas-primary/60 hover:text-atlas-primary"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Bottom-left basemap mode switcher + scientific layer opacity */}
          <div className="pointer-events-auto absolute bottom-2.5 left-2.5 z-10 flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Basemap style"
              className="inline-flex items-center rounded-md border border-atlas-border bg-atlas-surface/95 p-0.5 text-[11px] shadow-sm backdrop-blur-sm"
            >
              <Layers
                className="mx-1.5 h-3 w-3 text-atlas-muted"
                aria-hidden="true"
              />
              {BASEMAP_OPTIONS.map((opt) => {
                const active = basemap === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setBasemap(opt.id)}
                    className={`rounded px-2 py-0.5 font-medium transition-colors ${
                      active
                        ? "bg-atlas-primary text-white"
                        : "text-atlas-muted hover:text-atlas-text"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {sceneId && tileMetadata && (
              <label className="flex items-center gap-1.5 rounded-md border border-atlas-border bg-atlas-surface/95 px-2 py-1 text-[11px] text-atlas-muted shadow-sm backdrop-blur-sm">
                <span>Layer</span>
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={Math.round(overlayOpacity * 100)}
                  aria-label="Scientific layer opacity"
                  onChange={(e) =>
                    setOverlayOpacity(Number(e.target.value) / 100)
                  }
                  className="h-1.5 w-16 accent-atlas-primary"
                />
                <span className="tabular-mono text-atlas-text">
                  {Math.round(overlayOpacity * 100)}%
                </span>
              </label>
            )}
          </div>

          {/* Bottom-right live resolved location name + coordinates + zoom (positioned above ScaleControl) */}
          <div className="pointer-events-none absolute bottom-8 right-2.5 z-10 flex max-w-[calc(100%-20px)] flex-wrap items-center gap-2 rounded-md border border-atlas-border bg-atlas-surface/95 px-2.5 py-1 text-[11px] text-atlas-text shadow-sm backdrop-blur-sm">
            <span className="inline-flex items-center gap-1 truncate font-medium">
              <MapPin
                className="h-3 w-3 shrink-0 text-atlas-primary"
                aria-hidden="true"
              />
              <span className="max-w-[200px] truncate">{resolvedLocation}</span>
            </span>
            {userLocation?.accuracyMeters && (
              <span className="tabular-mono rounded bg-atlas-bg px-1 text-[10px] text-atlas-muted">
                ±{userLocation.accuracyMeters} m
              </span>
            )}
            <span className="tabular-mono text-[10px] text-atlas-muted">
              {formatCoordinates(displayCoords[0], displayCoords[1], 4)}
            </span>
            <span className="tabular-mono text-[10px] text-atlas-muted">
              Z{zoomLevel.toFixed(1)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
