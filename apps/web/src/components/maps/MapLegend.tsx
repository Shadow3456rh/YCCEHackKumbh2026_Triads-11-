import type { SceneTileMetadataResponse, TileLayerType } from "@/lib/api/types";

interface MapLegendProps {
  layer: TileLayerType;
  metadata: SceneTileMetadataResponse | null;
}

export function MapLegend({ layer, metadata }: MapLegendProps) {
  const layerInfo =
    metadata?.layers.find((entry) => entry.layer === layer) ?? null;

  return (
    <div
      aria-label="Map layer legend"
      className="rounded-lg border border-atlas-border bg-atlas-surface px-3 py-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-atlas-text">
          {layerInfo?.label ?? `Layer: ${layer.toUpperCase()}`}
        </span>
        {metadata && (
          <span className="tabular-mono text-[11px] text-atlas-muted">
            {metadata.sensor === "sentinel2" ? "Sentinel-2 L2A" : "NASA EMIT L2A"}{" "}
            · {metadata.crs} · {metadata.acquired_at.slice(0, 10)} UTC
          </span>
        )}
      </div>

      {layerInfo && layerInfo.legend.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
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
                {entry.label}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[11px] text-atlas-muted">
          Select a prepared scene to display layer color classes and provenance.
          Environmental severity colors appear exclusively on stress data.
        </p>
      )}
    </div>
  );
}
