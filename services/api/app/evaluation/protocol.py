"""Frozen evaluation protocol, split leakage guards, lead-time calculation, and dev runner."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

import numpy as np

from app.evaluation.baselines import compute_rgb_exg, detect_rgb_anomaly
from app.science.config import load_science_config
from app.science.temporal import (
    TemporalObservation,
    analyze_temporal_stack,
    compute_past_reference,
)

_REPO_ROOT = Path(__file__).resolve().parents[4]
_PROTOCOL_PATH = _REPO_ROOT / "configs" / "evaluation_protocol.json"
_SPLITS_PATH = _REPO_ROOT / "manifests" / "splits.json"

LeadOutcome = Literal[
    "matched_lead",
    "spectral_only_rgb_censored",
    "rgb_only_spectral_missed",
    "both_missed",
    "insufficient_history",
]


class DataLeakageError(Exception):
    """Raised when held-out/blind scenes or evaluation labels are passed into fitting/dev paths."""


@lru_cache(maxsize=1)
def load_evaluation_protocol() -> dict[str, Any]:
    return json.loads(_PROTOCOL_PATH.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def load_split_manifest() -> dict[str, Any]:
    return json.loads(_SPLITS_PATH.read_text(encoding="utf-8"))


def assert_dev_only_scenes(
    scene_ids: list[str],
    split_manifest: dict[str, Any] | None = None,
) -> None:
    """Block any held-out/blind scene ID from entering calibration or dev evaluation."""
    manifest = split_manifest or load_split_manifest()
    held_out = manifest.get("splits", {}).get("held_out", {})
    blind_ids: set[str] = set()
    for region in held_out.get("regions", []):
        for sid in region.get("scene_ids", []):
            blind_ids.add(str(sid))

    leaked = [sid for sid in scene_ids if sid in blind_ids]
    if leaked:
        raise DataLeakageError(
            f"Blind held-out scene(s) cannot be used in dev/fitting paths: {', '.join(leaked)}"
        )


def first_persistent_alert_date(
    *,
    dates: list[datetime],
    alerts: list[bool],
    valid_flags: list[bool],
    persistence: int = 2,
) -> datetime | None:
    """Return the first date where `alerts` holds for `persistence` consecutive valid steps."""
    consec = 0
    for dt, alert, valid in zip(dates, alerts, valid_flags, strict=True):
        if not valid:
            continue
        if alert:
            consec += 1
            if consec >= persistence:
                return dt
        else:
            consec = 0
    return None


@dataclass(frozen=True)
class LeadTimeEventResult:
    """Lead-time comparison for a single field/pixel event."""

    outcome: LeadOutcome
    spectral_alert_date: datetime | None
    rgb_alert_date: datetime | None
    lead_days: int | None
    valid_observations: int


def compute_lead_time(
    *,
    dates: list[datetime],
    spectral_alerts: list[bool],
    rgb_alerts: list[bool],
    valid_flags: list[bool],
    insufficient_history_flags: list[bool] | None = None,
    persistence: int = 2,
) -> LeadTimeEventResult:
    """Compute matched lead time = RGB alert date - Spectral alert date (days)."""
    valid_count = sum(1 for v in valid_flags if v)
    if insufficient_history_flags is not None and all(insufficient_history_flags):
        return LeadTimeEventResult(
            outcome="insufficient_history",
            spectral_alert_date=None,
            rgb_alert_date=None,
            lead_days=None,
            valid_observations=valid_count,
        )

    spec_dt = first_persistent_alert_date(
        dates=dates,
        alerts=spectral_alerts,
        valid_flags=valid_flags,
        persistence=persistence,
    )
    rgb_dt = first_persistent_alert_date(
        dates=dates,
        alerts=rgb_alerts,
        valid_flags=valid_flags,
        persistence=persistence,
    )

    if spec_dt is not None and rgb_dt is not None:
        return LeadTimeEventResult(
            outcome="matched_lead",
            spectral_alert_date=spec_dt,
            rgb_alert_date=rgb_dt,
            lead_days=(rgb_dt.date() - spec_dt.date()).days,
            valid_observations=valid_count,
        )
    if spec_dt is not None and rgb_dt is None:
        return LeadTimeEventResult(
            outcome="spectral_only_rgb_censored",
            spectral_alert_date=spec_dt,
            rgb_alert_date=None,
            lead_days=None,
            valid_observations=valid_count,
        )
    if spec_dt is None and rgb_dt is not None:
        return LeadTimeEventResult(
            outcome="rgb_only_spectral_missed",
            spectral_alert_date=None,
            rgb_alert_date=rgb_dt,
            lead_days=None,
            valid_observations=valid_count,
        )
    return LeadTimeEventResult(
        outcome="both_missed",
        spectral_alert_date=None,
        rgb_alert_date=None,
        lead_days=None,
        valid_observations=valid_count,
    )


def evaluate_dev_series(
    observations: list[TemporalObservation],
    *,
    split_manifest: dict[str, Any] | None = None,
    seed: int = 42,
    sample_stride: int = 1,
) -> dict[str, Any]:
    """Run deterministic temporal + RGB + naive baseline evaluation on dev-split observations."""
    protocol = load_evaluation_protocol()
    t_cfg = load_science_config()["temporal"]
    assert_dev_only_scenes([o.scene_id for o in observations], split_manifest=split_manifest)

    stack = analyze_temporal_stack(observations)
    persistence = int(protocol["event_definition"]["persistence_consecutive_obs"])

    # Compute causal RGB ExG alerts on identical observations/masks
    past_times: list[datetime] = []
    past_exg: list[np.ndarray] = []
    past_elig: list[np.ndarray] = []
    rgb_alerts_per_step: list[np.ndarray] = []
    dates: list[datetime] = []

    for obs, step in zip(
        sorted(observations, key=lambda o: o.acquired_at),
        stack.steps,
        strict=True,
    ):
        dates.append(obs.acquired_at)
        exg_t = compute_rgb_exg(
            obs.cube_bip,
            sensor=obs.sensor,
            band_names=obs.band_names,
            wavelengths_nm=obs.wavelengths_nm,
            valid_band_mask=step.science.valid_band_mask,
        )
        exg_ref = compute_past_reference(
            target_time=obs.acquired_at,
            past_times=past_times,
            past_ndvi=past_exg,
            past_ndre=past_exg,
            past_ndmi=past_exg,
            past_sam=past_exg,
            past_eligible=past_elig,
            shape=(stack.height, stack.width),
            min_past_obs=int(t_cfg["min_past_valid_observations"]),
            max_lookback_days=int(t_cfg["max_lookback_days"]),
        )
        rgb_flag, _ = detect_rgb_anomaly(
            exg_t=exg_t,
            ref_exg=exg_ref.ref_ndvi,
            eligible_mask=step.science.masks.eligible_mask,
            insufficient_history=step.reference.insufficient_history,
        )
        rgb_alerts_per_step.append(rgb_flag)
        past_times.append(obs.acquired_at)
        past_exg.append(exg_t)
        past_elig.append(step.science.masks.eligible_mask)

    outcome_counts: dict[str, int] = {
        "matched_lead": 0,
        "spectral_only_rgb_censored": 0,
        "rgb_only_spectral_missed": 0,
        "both_missed": 0,
        "insufficient_history": 0,
    }
    lead_days_list: list[int] = []

    for r in range(0, stack.height, max(1, sample_stride)):
        for c in range(0, stack.width, max(1, sample_stride)):
            spec_series = [bool(s.spectral_alert[r, c]) for s in stack.steps]
            rgb_series = [bool(a[r, c]) for a in rgb_alerts_per_step]
            valid_series = [bool(s.science.masks.valid_observation_mask[r, c]) for s in stack.steps]
            insuff_series = [bool(s.reference.insufficient_history[r, c]) for s in stack.steps]
            res = compute_lead_time(
                dates=dates,
                spectral_alerts=spec_series,
                rgb_alerts=rgb_series,
                valid_flags=valid_series,
                insufficient_history_flags=insuff_series,
                persistence=persistence,
            )
            outcome_counts[res.outcome] += 1
            if res.lead_days is not None:
                lead_days_list.append(res.lead_days)

    cadence_days = [
        round((dates[i] - dates[i - 1]).total_seconds() / 86400.0, 2)
        for i in range(1, len(dates))
    ]
    step_summaries = []
    for step, rgb_arr in zip(stack.steps, rgb_alerts_per_step, strict=True):
        step_summaries.append(
            {
                "scene_id": step.scene_id,
                "acquired_at": step.acquired_at.isoformat(),
                "valid_coverage_pct": step.valid_coverage_pct,
                "eligible_coverage_pct": step.eligible_coverage_pct,
                "insufficient_history_pixels": int(step.reference.insufficient_history.sum()),
                "spectral_alert_pixels": int(step.spectral_alert.sum()),
                "rgb_alert_pixels": int(rgb_arr.sum()),
                "naive_red_flagged_pixels": int(step.science.naive_baseline_flagged.sum()),
                "harvest_ambiguous_pixels": int(step.possible_harvest_or_phenology.sum()),
                "exclusion_reasons": step.science.masks.reason_counts,
            }
        )

    return {
        "protocol_version": protocol["protocol_version"],
        "science_config_version": stack.config_version,
        "seed": seed,
        "sensor": stack.sensor,
        "observation_count": len(stack.steps),
        "cadence_days": cadence_days,
        "matched_lead_sample_size": len(lead_days_list),
        "matched_lead_median_days": (
            float(np.median(lead_days_list)) if lead_days_list else None
        ),
        "outcome_counts": outcome_counts,
        "steps": step_summaries,
        "absent_ground_truth": protocol["absent_ground_truth"],
        "uncertainty_note": stack.uncertainty_note,
    }
