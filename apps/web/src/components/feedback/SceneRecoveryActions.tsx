"use client";

import React, { useState } from "react";
import { ApiError } from "@/lib/api/client";
import {
  getJobStatus,
  prepareScene,
  startFetchJob,
} from "@/lib/api/scenes";
import type { SceneRecord } from "@/lib/api/types";
import { useEstimatedProgress } from "@/lib/performance/use-estimated-progress";
import { useAtlas } from "@/lib/state/atlas-context";

function computeBoundedFetchBbox(
  sceneBbox: [number, number, number, number],
  regionBbox?: [number, number, number, number] | null,
): [number, number, number, number] {
  const clamp = (val: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, val));

  let base: [number, number, number, number] = sceneBbox;
  if (regionBbox) {
    const ix0 = Math.max(sceneBbox[0], regionBbox[0]);
    const iy0 = Math.max(sceneBbox[1], regionBbox[1]);
    const ix1 = Math.min(sceneBbox[2], regionBbox[2]);
    const iy1 = Math.min(sceneBbox[3], regionBbox[3]);
    if (ix1 - ix0 > 0.01 && iy1 - iy0 > 0.01) {
      base = [ix0, iy0, ix1, iy1];
    }
  }

  const cx = (base[0] + base[2]) / 2;
  const cy = (base[1] + base[3]) / 2;
  const halfLon = Math.min((base[2] - base[0]) / 2, 0.1);
  const halfLat = Math.min((base[3] - base[1]) / 2, 0.1);

  const minLon = Number(clamp(cx - halfLon, sceneBbox[0], sceneBbox[2]).toFixed(5));
  const minLat = Number(clamp(cy - halfLat, sceneBbox[1], sceneBbox[3]).toFixed(5));
  const maxLon = Number(clamp(cx + halfLon, sceneBbox[0], sceneBbox[2]).toFixed(5));
  const maxLat = Number(clamp(cy + halfLat, sceneBbox[1], sceneBbox[3]).toFixed(5));
  return [minLon, minLat, maxLon, maxLat];
}

/**
 * Shared one-click recovery actions when a selected scene is not yet normalized.
 */
export function SceneRecoveryActions() {
  const {
    selectedRegion,
    scenes,
    selectedScene,
    selectScene,
    refreshScenes,
    reloadRuntimeSceneData,
  } = useAtlas();
  const [preparing, setPreparing] = useState(false);
  const [phaseLabel, setPhaseLabel] = useState("Preparing scene…");
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const estimate = useEstimatedProgress({
    active: preparing,
    estimatedSeconds: phaseLabel.includes("Downloading") ? 45 : 5,
  });

  const readyScene = scenes.find((s) => s.is_prepared);
  const canPrepare = Boolean(selectedScene && !selectedScene.is_prepared);

  const fetchThenPrepare = async (scene: SceneRecord) => {
    setPhaseLabel("Downloading bands…");
    const bbox = computeBoundedFetchBbox(scene.bbox, selectedRegion?.bbox);
    let job = await startFetchJob({
      sensor: scene.sensor,
      source_item_id: scene.source_item_id,
      aoi: { bbox },
      collection_id: scene.collection_id,
    });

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
    }

    if (job.state === "error") {
      throw new Error(job.message || "Failed to download raw scene bands.");
    }
    if (!job.scene_id && job.state !== "ready") {
      throw new Error("Timed out waiting for raw band download.");
    }

    const targetSceneId = job.scene_id || scene.scene_id;
    setPhaseLabel("Normalizing cube…");
    await prepareScene(targetSceneId, {});
    await refreshScenes();
    selectScene(targetSceneId);
    reloadRuntimeSceneData();
  };

  const handlePrepareNow = async () => {
    if (!selectedScene) return;
    setPreparing(true);
    setErrMsg(null);

    const needsFetchFirst =
      selectedScene.status === "discovered" ||
      (selectedScene.local_artifact_ids.length === 0 &&
        selectedScene.acquisition_mode === "live");

    try {
      if (needsFetchFirst) {
        await fetchThenPrepare(selectedScene);
      } else {
        setPhaseLabel("Normalizing cube…");
        try {
          await prepareScene(selectedScene.scene_id, {});
          await refreshScenes();
          reloadRuntimeSceneData();
        } catch (err) {
          if (
            err instanceof ApiError &&
            err.errorCode === "MISSING_LOCAL_ASSET" &&
            selectedScene.acquisition_mode === "live"
          ) {
            await fetchThenPrepare(selectedScene);
          } else {
            throw err;
          }
        }
      }
    } catch (err) {
      setErrMsg(
        err instanceof ApiError
          ? `${err.errorCode ?? "PREPARE_ERROR"}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Preparation failed",
      );
    } finally {
      setPreparing(false);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        {canPrepare && (
          <button
            type="button"
            disabled={preparing}
            onClick={() => void handlePrepareNow()}
            className="rounded-md border border-atlas-primary bg-atlas-primary px-2.5 py-1 text-[11px] font-medium text-white hover:bg-atlas-primary/90 disabled:opacity-60"
          >
            {preparing
              ? `${phaseLabel} (${estimate.formatted})`
              : selectedScene?.status === "discovered"
                ? "Fetch & Prepare Scene"
                : "Prepare Scene Now"}
          </button>
        )}
        {readyScene && readyScene.scene_id !== selectedScene?.scene_id && (
          <button
            type="button"
            onClick={() => selectScene(readyScene.scene_id)}
            className="rounded-md border border-atlas-primary bg-atlas-surface px-2.5 py-1 text-[11px] font-medium text-atlas-primary hover:bg-atlas-primary/5"
          >
            Switch to Ready Scene ({readyScene.acquired_at.slice(0, 10)})
          </button>
        )}
      </div>
      {errMsg && <p className="break-words text-[11px] text-atlas-muted">{errMsg}</p>}
    </div>
  );
}
