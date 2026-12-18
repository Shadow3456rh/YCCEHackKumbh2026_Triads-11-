import React, { memo } from "react";
import type { SceneTileMetadataResponse, TileLayerType } from "@/lib/api/types";
import { formatSensorName } from "@/lib/formatters";

interface MapLegendProps {
  layer: TileLayerType;
  metadata: SceneTileMetadataResponse | null;
}

const FRIENDLY_LAYER_TITLES: Record<TileLayerType, string> = {
  stress: "Crop Health Guide",
  rgb: "Real Satellite Photo",
  ndvi: "Crop Greenness Guide",
  quality: "Clouds, Water & Bare Soil",
  cloud_mask: "Cloud & Shadow Mask",
};

export const MapLegend = memo(function MapLegend({
  layer,
  metadata,
}: MapLegendProps) {
  const layerInfo =
    metadata?.layers.find((entry) => entry.layer === layer) ?? null;

  return (
    <div
      aria-label="Map layer legend"
      className="rounded-lg border border-atlas-border bg-atlas-surface px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-atlas-text">
          {FRIENDLY_LAYER_TITLES[layer] ?? layerInfo?.label ?? layer.toUpperCase()}
        </span>
        {metadata && (
          <span className="tabular-mono text-[11px] text-atlas-muted">
            {formatSensorName(metadata.sensor)} · {metadata.acquired_at.slice(0, 10)}
          </span>
        )}
      </div>

      {layerInfo && layerInfo.legend.length > 0 ? (
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
          {layerInfo.legend.map((entry) => (
            <li
              key={`${entry.label}-${entry.color_hex}`}
              className="flex items-center gap-1.5"
              title={entry.description}
            >
              <span
                aria-hidden="true"
                className="inline-block h-3 w-3 shrink-0 rounded-sm border border-atlas-border"
                style={{ backgroundColor: entry.color_hex }}
              />
              <span className="text-[11px] font-medium text-atlas-text">
                {entry.label === "Unknown / Excluded" ? "Skipped Area" : entry.label}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[11px] text-atlas-muted">
          Pick a ready satellite image to color this map.
        </p>
      )}
    </div>
  );
});
