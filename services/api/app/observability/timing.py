"""Secret-safe runtime latency, memory, and engine observability tracker."""

from __future__ import annotations

import os
import threading
from collections import deque
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

import psutil

from app.science.sam import get_active_science_engine


@dataclass(frozen=True)
class PixelQueryObservation:
    """Single recorded runtime /pixel timing observation (no coordinates or secrets)."""

    timestamp_utc: str
    elapsed_ms: float
    server_timing_ms: float
    analysis_status: str
    error: bool


def _percentile(ordered: list[float], p: float) -> float:
    if not ordered:
        return 0.0
    rank = (p / 100.0) * (len(ordered) - 1)
    lo = int(rank)
    hi = min(lo + 1, len(ordered) - 1)
    weight = rank - lo
    return ordered[lo] * (1.0 - weight) + ordered[hi] * weight


class RuntimeMetricsTracker:
    """Bounded thread-safe ring buffer tracking pixel query latency and process memory."""

    def __init__(self, *, max_samples: int = 500) -> None:
        self._samples: deque[PixelQueryObservation] = deque(maxlen=max_samples)
        self._total_queries = 0
        self._total_errors = 0
        self._lock = threading.Lock()
        self._process = psutil.Process(os.getpid())

    def record_pixel_query(
        self,
        *,
        elapsed_ms: float,
        server_timing_ms: float,
        analysis_status: str,
        error: bool = False,
    ) -> None:
        obs = PixelQueryObservation(
            timestamp_utc=datetime.now(UTC).isoformat(),
            elapsed_ms=round(float(elapsed_ms), 3),
            server_timing_ms=round(float(server_timing_ms), 3),
            analysis_status=analysis_status,
            error=error,
        )
        with self._lock:
            self._total_queries += 1
            if error:
                self._total_errors += 1
            else:
                self._samples.append(obs)

    def snapshot(self, *, configured_engine: Literal["auto", "rust", "python"] = "auto") -> dict:
        with self._lock:
            values = sorted(item.elapsed_ms for item in self._samples)
            total_q = self._total_queries
            total_err = self._total_errors
            sample_count = len(values)

        mem_info = self._process.memory_info()
        rss_mb = round(mem_info.rss / (1024 * 1024), 2)
        peak_rss_mb = round(
            getattr(mem_info, "peak_wset", mem_info.rss) / (1024 * 1024),
            2,
        )

        active_engine = get_active_science_engine(configured_engine)
        return {
            "configured_science_engine": configured_engine,
            "active_science_engine": active_engine,
            "pixel_queries_total": total_q,
            "pixel_errors_total": total_err,
            "recent_sample_count": sample_count,
            "pixel_latency_ms": {
                "p50": round(_percentile(values, 50.0), 3),
                "p95": round(_percentile(values, 95.0), 3),
                "p99": round(_percentile(values, 99.0), 3),
                "max": round(values[-1], 3) if values else 0.0,
            },
            "process_memory_mb": {
                "rss_mb": rss_mb,
                "peak_working_set_mb": peak_rss_mb,
            },
        }
