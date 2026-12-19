"use client";

import React, {
  memo,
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
import { getSuperpixelStats } from "@/lib/api/runtime";
import type {
  FieldClusterZone,
  SceneTileMetadataResponse,
  SuperpixelStatsResponse,
  TileLayerType,
} from "@/lib/api/types";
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
  clusters?: FieldClusterZone[];
  onClusterClick?: (cluster: FieldClusterZone) => void;
  superpixelMode?: boolean;
  onToggleSuperpixel?: () => void;
  viewport?: ViewportState | null;
  onViewportChange?: (vp: ViewportState) => void;
  heightClass?: string;
  interactive?: boolean;
  compact?: boolean;
  hideFooter?: boolean;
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

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function normalizeDrawnBbox(
  a: [number, number],
  b: [number, number],
): [number, number, number, number] {
  const minLon = Math.max(-180, Math.min(a[0], b[0]));
  const minLat = Math.max(-85, Math.min(a[1], b[1]));
  const maxLon = Math.min(180, Math.max(a[0], b[0]));
  const maxLat = Math.min(85, Math.max(a[1], b[1]));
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
      className={`relative flex w-full cursor-crosshair items-center justify-center overflow-hidden rounded-atlas border border-atlas-border bg-[#E8EEF5] ${heightClass}`}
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

export const AtlasMap = memo(function AtlasMap({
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
  clusters,
  onClusterClick,
  superpixelMode: controlledSuperpixelMode,
  onToggleSuperpixel,
  viewport,
  onViewportChange,
  heightClass = "h-[480px] sm:h-[560px]",
  interactive = true,
  compact = false,
  hideFooter = false,
  loadingOverlay = false,
  ariaLabel = "Geospatial satellite map",
}: AtlasMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const coordsSpanRef = useRef<HTMLSpanElement | null>(null);
  const zoomSpanRef = useRef<HTMLSpanElement | null>(null);
  const pendingCoordsRef = useRef<[number, number]>([78.96, 21.15]);
  const pendingZoomRef = useRef<number>(4.5);
  const hudRafRef = useRef<number | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [mapTilesLoading, setMapTilesLoading] = useState(false);
  const tileLoadTimerRef = useRef<number | null>(null);

  const [basemap, setBasemap] = useState<BasemapStyleId>("satellite");
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.88);
  const [showCloudMask, setShowCloudMask] = useState<boolean>(true);
  const [internalSuperpixelMode, setInternalSuperpixelMode] =
    useState<boolean>(false);
  const [spStats, setSpStats] = useState<SuperpixelStatsResponse | null>(null);
  const superpixelActive =
    controlledSuperpixelMode !== undefined
      ? controlledSuperpixelMode
      : internalSuperpixelMode;
  const handleToggleSuperpixel = useCallback(() => {
    if (onToggleSuperpixel) {
      onToggleSuperpixel();
    } else {
      setInternalSuperpixelMode((prev) => !prev);
    }
  }, [onToggleSuperpixel]);
  const [is3D, setIs3D] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [drawAnchor, setDrawAnchor] = useState<[number, number] | null>(null);
  const [drawHover, setDrawHover] = useState<[number, number] | null>(null);
  const [centerCoords, setCenterCoords] = useState<[number, number]>([78.96, 21.15]);
  const [resolvedLocation, setResolvedLocation] = useState<string>("Central India");

  // Real-time search & GPS geolocation states
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PlaceMatch[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<UserLocationMarker | null>(null);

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

  const clustersRef = useRef(clusters);
  clustersRef.current = clusters;

  const onClusterClickRef = useRef(onClusterClick);
  onClusterClickRef.current = onClusterClick;

  const clusterClickHandledRef = useRef(false);

  const scheduleHudUpdate = useCallback(() => {
    if (hudRafRef.current !== null || typeof window === "undefined") return;
    hudRafRef.current = window.requestAnimationFrame(() => {
      hudRafRef.current = null;
      if (coordsSpanRef.current) {
        const [lon, lat] = pendingCoordsRef.current;
        coordsSpanRef.current.textContent = formatCoordinates(lon, lat, 4);
      }
      if (zoomSpanRef.current) {
        zoomSpanRef.current.textContent = `Z${pendingZoomRef.current.toFixed(1)}`;
      }
    });
  }, []);

  useEffect(() => {
    if (!drawAoiMode) {
      setDrawAnchor(null);
      setDrawHover(null);
    }
  }, [drawAoiMode]);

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
        pendingCoordsRef.current = defaultCenter;
        pendingZoomRef.current = initialZoom;
        setCenterCoords(defaultCenter);
        scheduleHudUpdate();

        instance = new maplibre.Map({
          container,
          style: OFFLINE_MAP_STYLE,
          center: defaultCenter,
          zoom: initialZoom,
          interactive,
          attributionControl: false,
          preserveDrawingBuffer: true,
          maxTileCacheSize: 512,
          fadeDuration: 200,
          trackResize: true,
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
          pendingCoordsRef.current = [ev.lngLat.lng, ev.lngLat.lat];
          scheduleHudUpdate();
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

          if (clusterClickHandledRef.current) {
            clusterClickHandledRef.current = false;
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
          pendingCoordsRef.current = [c.lng, c.lat];
          pendingZoomRef.current = z;
          scheduleHudUpdate();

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

        instance.on("moveend", () => {
          if (!instance || typeof instance.getCenter !== "function") return;
          const c = instance.getCenter();
          setCenterCoords([c.lng, c.lat]);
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
      if (hudRafRef.current !== null) {
        window.cancelAnimationFrame(hudRafRef.current);
        hudRafRef.current = null;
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
    }, 260);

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
          "raster-fade-duration": 220,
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
            "raster-fade-duration": 220,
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
    const useSp = superpixelActive && (layer === "stress" || layer === "ndvi");
    const template = `${origin}${API_BASE}/api/v1/tiles/${encodeURIComponent(sceneId)}/${layer}/{z}/{x}/{y}.png${useSp ? "?superpixel=1" : ""}`;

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
          "raster-fade-duration": 240,
        },
      },
      beforeLayer,
    );

    if (lastFittedSceneRef.current !== sceneId && !viewport) {
      lastFittedSceneRef.current = sceneId;
      const targetBounds = aoiBbox ?? tileMetadata.bbox_wgs84;
      map.fitBounds(
        [
          [targetBounds[0], targetBounds[1]],
          [targetBounds[2], targetBounds[3]],
        ],
        {
          padding: compact ? 18 : 36,
          duration: prefersReducedMotion() ? 0 : 650,
          maxZoom: compact ? 15 : 14,
        },
      );
    }
    // Opacity updates are handled cleanly in the dedicated effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, sceneId, tileMetadata, layer, viewport, superpixelActive]);

  // Lazily fetch real SLIC superpixel segmentation stats when toggled on
  useEffect(() => {
    if (!superpixelActive || !sceneId || !tileMetadata || tileMetadata.scene_id !== sceneId) {
      setSpStats(null);
      return;
    }
    const controller = new AbortController();
    void getSuperpixelStats(sceneId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setSpStats(res);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSpStats(null);
        }
      });
    return () => controller.abort();
  }, [superpixelActive, sceneId, tileMetadata]);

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

  // Toggleable transparent Cloud & Shadow Mask overlay stacked over the active map layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || typeof map.getSource !== "function") return;

    const cmSourceId = "spectraearth-cloud-mask-source";
    const cmLayerId = "spectraearth-cloud-mask-layer";
    if (map.getLayer(cmLayerId)) {
      map.removeLayer(cmLayerId);
    }
    if (map.getSource(cmSourceId)) {
      map.removeSource(cmSourceId);
    }

    const shouldRender =
      showCloudMask &&
      layer !== "cloud_mask" &&
      layer !== "quality" &&
      Boolean(sceneId && tileMetadata && tileMetadata.scene_id === sceneId);

    if (!shouldRender || !sceneId || !tileMetadata) return;

    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://127.0.0.1:3000";
    const template = `${origin}${API_BASE}/api/v1/tiles/${encodeURIComponent(sceneId)}/cloud_mask/{z}/{x}/{y}.png`;

    map.addSource(cmSourceId, {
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
        id: cmLayerId,
        type: "raster",
        source: cmSourceId,
        paint: {
          "raster-opacity": 0.72,
          "raster-resampling": "nearest",
          "raster-fade-duration": 220,
        },
      },
      beforeLayer,
    );
  }, [mapReady, showCloudMask, layer, sceneId, tileMetadata]);

  // Interactive numbered ML field cluster pins on the map
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !mapReady ||
      typeof map.getSource !== "function" ||
      typeof map.addSource !== "function"
    ) {
      return;
    }

    const srcId = "atlas-clusters-source";
    const circleId = "atlas-clusters-circle-layer";
    const labelId = "atlas-clusters-label-layer";

    const clusterRiskColor = (risk: FieldClusterZone["risk_level"]): string => {
      switch (risk) {
        case "low":
          return "#2E7D32";
        case "watch":
          return "#D6A600";
        case "elevated":
          return "#DD751E";
        case "critical":
          return "#B83232";
      }
    };

    const list = clusters ?? [];
    if (list.length === 0) {
      if (map.getLayer(labelId)) map.removeLayer(labelId);
      if (map.getLayer(circleId)) map.removeLayer(circleId);
      if (map.getSource(srcId)) map.removeSource(srcId);
      return;
    }

    const geojson = {
      type: "FeatureCollection" as const,
      features: list.map((c) => ({
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [c.centroid_lon, c.centroid_lat],
        },
        properties: {
          zone_id: c.zone_id,
          rank: String(c.rank),
          label: c.cluster_label,
          risk_level: c.risk_level,
          color: clusterRiskColor(c.risk_level),
        },
      })),
    };

    const existing = map.getSource(srcId) as
      | { setData?: (d: typeof geojson) => void }
      | undefined;
    if (existing && typeof existing.setData === "function") {
      existing.setData(geojson);
    } else {
      map.addSource(srcId, { type: "geojson", data: geojson });
    }

    if (!map.getLayer(circleId)) {
      map.addLayer({
        id: circleId,
        type: "circle",
        source: srcId,
        paint: {
          "circle-radius": 11,
          "circle-color": ["get", "color"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#FFFFFF",
          "circle-opacity": 0.94,
        },
      });
    }

    if (!map.getLayer(labelId)) {
      map.addLayer({
        id: labelId,
        type: "symbol",
        source: srcId,
        layout: {
          "text-field": ["concat", "#", ["get", "rank"]],
          "text-size": 10,
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: {
          "text-color": "#FFFFFF",
        },
      });
    }

    if (typeof map.on !== "function" || typeof map.off !== "function") {
      return;
    }

    const handleClusterClick = (ev: {
      features?: Array<{ properties?: Record<string, unknown> }>;
    }) => {
      if (drawAoiModeRef.current) return;
      const zoneId = ev.features?.[0]?.properties?.zone_id;
      if (typeof zoneId !== "string") return;
      const match = clustersRef.current?.find((c) => c.zone_id === zoneId);
      if (!match) return;
      clusterClickHandledRef.current = true;
      window.setTimeout(() => {
        clusterClickHandledRef.current = false;
      }, 0);
      onClusterClickRef.current?.(match);
    };

    const handleMouseEnter = () => {
      if (drawAoiModeRef.current) return;
      const canvas =
        typeof map.getCanvas === "function" ? map.getCanvas() : null;
      if (canvas) canvas.style.cursor = "pointer";
    };

    const handleMouseLeave = () => {
      if (drawAoiModeRef.current) return;
      const canvas =
        typeof map.getCanvas === "function" ? map.getCanvas() : null;
      if (canvas) canvas.style.cursor = "";
    };

    map.on("click", circleId, handleClusterClick);
    map.on("mouseenter", circleId, handleMouseEnter);
    map.on("mouseleave", circleId, handleMouseLeave);

    return () => {
      map.off("click", circleId, handleClusterClick);
      map.off("mouseenter", circleId, handleMouseEnter);
      map.off("mouseleave", circleId, handleMouseLeave);
    };
  }, [mapReady, clusters]);

  // Update GeoJSON overlays (AOI, footprint, draw preview, user location, selected pixel + pulse rings)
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
    const locPulseLayer = "atlas-user-pulse-layer";
    const locLayer = "atlas-user-location-layer";
    const ptSource = "atlas-pixel-source";
    const ptPulseLayer = "atlas-pixel-pulse-layer";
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
          {
            padding: 48,
            duration: prefersReducedMotion() ? 0 : 600,
            maxZoom: 12,
          },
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
        id: locPulseLayer,
        type: "circle",
        source: locSource,
        paint: {
          "circle-radius": 8,
          "circle-color": "#2457D6",
          "circle-opacity": 0,
          "circle-stroke-color": "#2457D6",
          "circle-stroke-width": 1.5,
          "circle-stroke-opacity": 0,
        },
      });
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
        id: ptPulseLayer,
        type: "circle",
        source: ptSource,
        paint: {
          "circle-radius": 6,
          "circle-color": "#2457D6",
          "circle-opacity": 0,
          "circle-stroke-color": "#2457D6",
          "circle-stroke-width": 2,
          "circle-stroke-opacity": 0,
        },
      });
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

  // Smooth ripple animation on selected pixel or GPS marker (honors reduced motion)
  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !mapReady ||
      compact ||
      prefersReducedMotion() ||
      typeof map.getLayer !== "function" ||
      typeof map.setPaintProperty !== "function"
    ) {
      return;
    }

    const pulseTargets: string[] = [];
    if (selectedPixel && map.getLayer("atlas-pixel-pulse-layer")) {
      pulseTargets.push("atlas-pixel-pulse-layer");
    }
    if (userLocation && map.getLayer("atlas-user-pulse-layer")) {
      pulseTargets.push("atlas-user-pulse-layer");
    }
    if (pulseTargets.length === 0) return;

    let rafId = 0;
    const startedAt = performance.now();
    const durationMs = 1400;

    const step = (now: number) => {
      const elapsed = now - startedAt;
      if (elapsed >= durationMs) {
        for (const layerId of pulseTargets) {
          if (map.getLayer(layerId)) {
            map.setPaintProperty(layerId, "circle-opacity", 0);
            map.setPaintProperty(layerId, "circle-stroke-opacity", 0);
          }
        }
        return;
      }
      const cycle = ((elapsed / 700) % 1);
      const radius = 7 + cycle * 20;
      const opacity = 0.55 * (1 - cycle);
      for (const layerId of pulseTargets) {
        if (map.getLayer(layerId)) {
          map.setPaintProperty(layerId, "circle-radius", radius);
          map.setPaintProperty(layerId, "circle-opacity", opacity * 0.35);
          map.setPaintProperty(layerId, "circle-stroke-opacity", opacity);
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [mapReady, compact, selectedPixel, userLocation]);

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
          duration: prefersReducedMotion() ? 0 : 850,
          curve: 1.35,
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
            ? "Location permission denied. Search a place or enter lat, lon."
            : "Unable to acquire GPS fix. Search a place or enter lat, lon.",
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  };

  const handleFitBounds = () => {
    const map = mapRef.current;
    if (!map || typeof map.fitBounds !== "function") return;
    const duration = prefersReducedMotion() ? 0 : 600;
    if (tileMetadata) {
      map.fitBounds(
        [
          [tileMetadata.bbox_wgs84[0], tileMetadata.bbox_wgs84[1]],
          [tileMetadata.bbox_wgs84[2], tileMetadata.bbox_wgs84[3]],
        ],
        { padding: 36, duration, maxZoom: 14 },
      );
      return;
    }
    if (aoiBbox) {
      map.fitBounds(
        [
          [aoiBbox[0], aoiBbox[1]],
          [aoiBbox[2], aoiBbox[3]],
        ],
        { padding: 48, duration, maxZoom: 12 },
      );
      return;
    }
    map.flyTo({ center: [78.96, 21.15], zoom: 4.5, duration });
  };

  const handleToggle3D = () => {
    const map = mapRef.current;
    const next = !is3D;
    setIs3D(next);
    if (map && typeof map.easeTo === "function") {
      map.easeTo({
        pitch: next ? 48 : 0,
        bearing: next ? -12 : 0,
        duration: prefersReducedMotion() ? 0 : 550,
      });
    }
  };

  const activeMapLoading =
    !compact && (mapTilesLoading || loadingOverlay || locatingGps);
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

  // Secondary Swipe / Split pane: pure unobstructed map canvas matching base dimensions 1:1
  if (compact) {
    return (
      <div
        data-testid="atlas-map-surface"
        data-render-mode="maplibre-webgl"
        aria-label={ariaLabel}
        className={`relative w-full overflow-hidden rounded-atlas border border-atlas-border bg-[#E8EEF5] ${heightClass}`}
      >
        <div
          ref={containerRef}
          className="h-full w-full"
          style={{
            cursor: drawAoiMode || onPixelClick ? "crosshair" : "grab",
          }}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="atlas-map-surface"
      data-render-mode="maplibre-webgl"
      aria-label={ariaLabel}
      className={
        isFullscreen
          ? "fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden bg-atlas-surface"
          : "flex w-full flex-col overflow-hidden rounded-atlas border border-atlas-border bg-atlas-surface"
      }
    >
      {/* Top Toolbar OUTSIDE map canvas */}
      {interactive && (
        <div className="flex flex-col gap-1.5 border-b border-atlas-border bg-atlas-skyTint/90 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <div className="flex h-8 items-center gap-1.5 rounded-md border border-atlas-border bg-atlas-surface px-2.5 transition-colors focus-within:border-atlas-primary focus-within:ring-1 focus-within:ring-atlas-primary">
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
                    placeholder="Search village, city, or lat, lon…"
                    aria-label="Search map location"
                    className="w-44 bg-transparent text-xs text-atlas-text placeholder:text-atlas-muted focus:outline-none sm:w-56"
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
                              className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left transition-colors hover:bg-atlas-bg"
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
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-atlas-border bg-atlas-surface px-2.5 text-xs font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary disabled:opacity-60"
              >
                <LocateFixed
                  className={`h-3.5 w-3.5 text-atlas-primary ${
                    locatingGps ? "animate-pulse" : ""
                  }`}
                  aria-hidden="true"
                />
                <span>{locatingGps ? "Locating…" : "My Location"}</span>
              </button>

              {onToggleDrawAoi && (
                <button
                  type="button"
                  onClick={onToggleDrawAoi}
                  className={`h-8 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                    drawAoiMode
                      ? "border-atlas-primary bg-atlas-primary text-white"
                      : "border-atlas-border bg-atlas-surface text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
                  }`}
                >
                  {drawAoiMode ? "Cancel Area Select" : "Select Area"}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleFitBounds}
                title="Fit map to active field or region"
                aria-label="Fit map to active scene or region"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-atlas-border bg-atlas-surface px-2 text-[11px] font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary"
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Fit</span>
              </button>
              <button
                type="button"
                onClick={handleToggle3D}
                aria-pressed={is3D}
                title={is3D ? "Switch to 2D top-down view" : "Tilt to 3D perspective"}
                aria-label="Toggle 3D map tilt"
                className={`inline-flex h-8 items-center justify-center rounded-md border px-2.5 text-[11px] font-semibold transition-colors ${
                  is3D
                    ? "border-atlas-primary bg-atlas-primary text-white"
                    : "border-atlas-border bg-atlas-surface text-atlas-text hover:border-atlas-primary/60 hover:text-atlas-primary"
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
                className="inline-flex h-8 items-center gap-1 rounded-md border border-atlas-border bg-atlas-surface px-2 text-[11px] font-medium text-atlas-text transition-colors hover:border-atlas-primary/60 hover:text-atlas-primary"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {isFullscreen ? "Exit" : "Full"}
                </span>
              </button>
            </div>
          </div>

          {(drawAoiMode || locationError) && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {drawAoiMode && (
                <span className="font-medium text-atlas-primary">
                  {drawAnchor
                    ? "Click 2nd corner on the map to finish your field box."
                    : "Click 1st corner anywhere on the map to draw a search box."}
                </span>
              )}
              {locationError && (
                <div className="flex items-center gap-2 text-atlas-muted">
                  <span>{locationError}</span>
                  <button
                    type="button"
                    aria-label="Dismiss location notice"
                    onClick={() => setLocationError(null)}
                    className="text-atlas-text hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Clean, unobstructed MapLibre Canvas */}
      <div
        className={`relative w-full overflow-hidden bg-[#E8EEF5] ${
          isFullscreen ? "min-h-0 flex-1" : heightClass
        }`}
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
            className="pointer-events-none absolute left-1/2 top-2.5 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-atlas-border bg-atlas-surface/95 px-3 py-1 text-[11px] font-medium text-atlas-text shadow-sm backdrop-blur-sm"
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
      </div>

      {/* Bottom Map Dock OUTSIDE map canvas */}
      {!hideFooter && (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-atlas-border bg-atlas-skyTint/90 px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Basemap style"
            className="inline-flex items-center rounded-md border border-atlas-border bg-atlas-skySoft p-0.5"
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
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={superpixelActive}
                onClick={handleToggleSuperpixel}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  superpixelActive
                    ? "border-atlas-primary bg-atlas-primary text-white shadow-sm"
                    : "border-atlas-border bg-white text-atlas-muted hover:border-atlas-primary/50 hover:text-atlas-primary"
                }`}
                title="Apply SLIC superpixel segmentation to group noisy pixels into smooth classified field zones (raw pixel inspection stays exact)"
              >
                <span>
                  {superpixelActive ? "Superpixels: On" : "Superpixels: Off"}
                </span>
              </button>
              {superpixelActive && spStats && spStats.superpixel_count > 0 && (
                <span
                  className="tabular-mono rounded-full bg-atlas-skySoft px-2 py-0.5 text-[10px] font-medium text-atlas-primary"
                  title={`${spStats.algorithm} (step ${spStats.step_px}px, ~${spStats.mean_pixels_per_superpixel} px/segment)`}
                >
                  {spStats.superpixel_count.toLocaleString()} zones
                </span>
              )}
              <button
                type="button"
                aria-pressed={showCloudMask}
                onClick={() => setShowCloudMask((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  showCloudMask
                    ? "border-atlas-primary/50 bg-atlas-skySoft text-atlas-primary"
                    : "border-atlas-border bg-white text-atlas-muted hover:text-atlas-text"
                }`}
                title="Show or hide masked clouds, shadows, and bare soil"
              >
                <span>{showCloudMask ? "Cloud Mask: On" : "Cloud Mask: Off"}</span>
              </button>
              <label className="flex items-center gap-1.5 text-atlas-muted">
                <span>Overlay</span>
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={Math.round(overlayOpacity * 100)}
                  aria-label="Scientific layer opacity"
                  onChange={(e) =>
                    setOverlayOpacity(Number(e.target.value) / 100)
                  }
                  className="h-1.5 w-20 accent-atlas-primary"
                />
                <span className="tabular-mono text-atlas-text">
                  {Math.round(overlayOpacity * 100)}%
                </span>
              </label>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-atlas-text">
          <span className="inline-flex items-center gap-1 font-medium">
            <MapPin
              className="h-3.5 w-3.5 shrink-0 text-atlas-primary"
              aria-hidden="true"
            />
            <span className="max-w-[240px] truncate">{resolvedLocation}</span>
          </span>
          {userLocation?.accuracyMeters && (
            <span className="tabular-mono rounded border border-atlas-border bg-atlas-surface px-1.5 py-0.5 text-[10px] text-atlas-muted">
              ±{userLocation.accuracyMeters} m
            </span>
          )}
          <span
            ref={coordsSpanRef}
            className="tabular-mono text-[10px] text-atlas-muted"
          >
            {formatCoordinates(centerCoords[0], centerCoords[1], 4)}
          </span>
          <span
            ref={zoomSpanRef}
            className="tabular-mono text-[10px] text-atlas-muted"
          >
            Z4.5
          </span>
        </div>
      </div>
      )}
    </div>
  );
});
