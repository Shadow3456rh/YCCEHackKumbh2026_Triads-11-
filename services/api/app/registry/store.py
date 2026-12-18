"""SQLite scene registry, job store, and refresh checkpoints."""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from app.schemas.jobs import JobState, JobStatus, JobType
from app.schemas.scenes import SceneRecord, SensorType


class RegistryStore:
    """Thread-safe SQLite metadata registry for scenes, jobs, and refresh state."""

    def __init__(self, db_path: Path) -> None:
        self._db_path = db_path
        is_memory = str(db_path) == ":memory:"
        if not is_memory:
            self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self._db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            if not is_memory:
                self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._init_schema()

    def _init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS scenes (
                scene_id TEXT PRIMARY KEY,
                sensor TEXT NOT NULL,
                source_item_id TEXT NOT NULL,
                version TEXT NOT NULL,
                acquired_at TEXT NOT NULL,
                ingested_at TEXT NOT NULL,
                status TEXT NOT NULL,
                record_json TEXT NOT NULL,
                UNIQUE(sensor, source_item_id, version)
            );

            CREATE INDEX IF NOT EXISTS idx_scenes_sensor_acquired
                ON scenes(sensor, acquired_at DESC);

            CREATE TABLE IF NOT EXISTS jobs (
                job_id TEXT PRIMARY KEY,
                job_type TEXT NOT NULL,
                dedupe_key TEXT,
                state TEXT NOT NULL,
                progress_if_known REAL,
                message TEXT NOT NULL,
                scene_id TEXT,
                discovered_count INTEGER NOT NULL DEFAULT 0,
                new_scenes_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                retryable INTEGER NOT NULL DEFAULT 0,
                error_code TEXT,
                manifest_path TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_jobs_dedupe
                ON jobs(dedupe_key, updated_at DESC);

            CREATE TABLE IF NOT EXISTS refresh_checkpoints (
                checkpoint_key TEXT PRIMARY KEY,
                last_checked_at TEXT NOT NULL,
                last_successful_at TEXT,
                last_state TEXT NOT NULL,
                last_error_code TEXT
            );
            """
        )
        self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def upsert_scene(self, record: SceneRecord) -> tuple[SceneRecord, bool]:
        """Insert or deduplicate a scene by (sensor, source_item_id, version)."""
        with self._lock:
            row = self._conn.execute(
                """
                SELECT record_json FROM scenes
                WHERE sensor = ? AND source_item_id = ? AND version = ?
                """,
                (record.sensor, record.source_item_id, record.version),
            ).fetchone()

            if row is None:
                self._conn.execute(
                    """
                    INSERT INTO scenes (
                        scene_id, sensor, source_item_id, version,
                        acquired_at, ingested_at, status, record_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        record.scene_id,
                        record.sensor,
                        record.source_item_id,
                        record.version,
                        record.acquired_at.isoformat(),
                        record.ingested_at.isoformat(),
                        record.status,
                        record.model_dump_json(),
                    ),
                )
                self._conn.commit()
                return record, True

            existing = SceneRecord.model_validate_json(row["record_json"])
            # Preserve fetched local artifacts if re-discovered during a catalog refresh.
            if existing.local_artifact_ids and not record.local_artifact_ids:
                merged = existing.model_copy(
                    update={
                        "aoi_coverage_pct": record.aoi_coverage_pct
                        if record.aoi_coverage_pct is not None
                        else existing.aoi_coverage_pct,
                        "fully_covers_aoi": record.fully_covers_aoi
                        if record.fully_covers_aoi is not None
                        else existing.fully_covers_aoi,
                    }
                )
            else:
                merged = record.model_copy(update={"scene_id": existing.scene_id})

            self._conn.execute(
                """
                UPDATE scenes
                SET acquired_at = ?, ingested_at = ?, status = ?, record_json = ?
                WHERE scene_id = ?
                """,
                (
                    merged.acquired_at.isoformat(),
                    merged.ingested_at.isoformat(),
                    merged.status,
                    merged.model_dump_json(),
                    existing.scene_id,
                ),
            )
            self._conn.commit()
            return merged, False

    def get_scene(self, scene_id: str) -> SceneRecord | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT record_json FROM scenes WHERE scene_id = ?",
                (scene_id,),
            ).fetchone()
            if row is None:
                return None
            return SceneRecord.model_validate_json(row["record_json"])

    def list_scenes(
        self,
        *,
        sensor: SensorType | None = None,
        acquisition_mode: Literal["live", "local"] | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[SceneRecord], int]:
        with self._lock:
            clauses: list[str] = []
            params: list[object] = []
            if sensor is not None:
                clauses.append("sensor = ?")
                params.append(sensor)
            if acquisition_mode is not None:
                clauses.append("json_extract(record_json, '$.acquisition_mode') = ?")
                params.append(acquisition_mode)

            where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
            total_row = self._conn.execute(
                f"SELECT COUNT(*) AS cnt FROM scenes {where_sql}",
                tuple(params),
            ).fetchone()
            rows = self._conn.execute(
                f"""
                SELECT record_json FROM scenes
                {where_sql}
                ORDER BY acquired_at DESC
                LIMIT ? OFFSET ?
                """,
                (*params, limit, offset),
            ).fetchall()
            total = int(total_row["cnt"]) if total_row else 0
            items = [SceneRecord.model_validate_json(r["record_json"]) for r in rows]
            return items, total

    def count_scenes(self) -> int:
        with self._lock:
            row = self._conn.execute("SELECT COUNT(*) AS cnt FROM scenes").fetchone()
            return int(row["cnt"]) if row else 0

    def count_local_ready_scenes(self) -> int:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT COUNT(*) AS cnt FROM scenes
                WHERE status IN ('fetched_raw', 'partial_coverage')
                  AND json_array_length(json_extract(record_json, '$.local_artifact_ids')) > 0
                """
            ).fetchone()
            return int(row["cnt"]) if row else 0

    def _row_to_job(self, row: sqlite3.Row) -> JobStatus:
        return JobStatus(
            job_id=row["job_id"],
            job_type=row["job_type"],
            state=row["state"],
            progress_if_known=row["progress_if_known"],
            message=row["message"],
            scene_id=row["scene_id"],
            discovered_count=int(row["discovered_count"]),
            new_scenes_count=int(row["new_scenes_count"]),
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"]),
            retryable=bool(row["retryable"]),
            error_code=row["error_code"],
            manifest_path=row["manifest_path"],
        )

    def find_reusable_job(self, dedupe_key: str) -> JobStatus | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT * FROM jobs
                WHERE dedupe_key = ? AND state IN ('queued', 'running', 'ready')
                ORDER BY updated_at DESC
                LIMIT 1
                """,
                (dedupe_key,),
            ).fetchone()
            return self._row_to_job(row) if row is not None else None

    def save_job(
        self,
        *,
        job_id: str,
        job_type: JobType,
        dedupe_key: str | None,
        state: JobState,
        progress_if_known: float | None,
        message: str,
        scene_id: str | None = None,
        discovered_count: int = 0,
        new_scenes_count: int = 0,
        retryable: bool = False,
        error_code: str | None = None,
        manifest_path: str | None = None,
    ) -> JobStatus:
        now = datetime.now(UTC).isoformat()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO jobs (
                    job_id, job_type, dedupe_key, state, progress_if_known,
                    message, scene_id, discovered_count, new_scenes_count,
                    created_at, updated_at, retryable, error_code, manifest_path
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job_id,
                    job_type,
                    dedupe_key,
                    state,
                    progress_if_known,
                    message,
                    scene_id,
                    discovered_count,
                    new_scenes_count,
                    now,
                    now,
                    int(retryable),
                    error_code,
                    manifest_path,
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
            assert row is not None
            return self._row_to_job(row)

    def update_job(
        self,
        job_id: str,
        *,
        state: JobState,
        progress_if_known: float | None,
        message: str,
        scene_id: str | None = None,
        discovered_count: int | None = None,
        new_scenes_count: int | None = None,
        retryable: bool = False,
        error_code: str | None = None,
        manifest_path: str | None = None,
    ) -> JobStatus:
        now = datetime.now(UTC).isoformat()
        with self._lock:
            current = self._conn.execute(
                "SELECT * FROM jobs WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            if current is None:
                raise KeyError(f"Job '{job_id}' not found.")
            self._conn.execute(
                """
                UPDATE jobs
                SET state = ?,
                    progress_if_known = ?,
                    message = ?,
                    scene_id = COALESCE(?, scene_id),
                    discovered_count = COALESCE(?, discovered_count),
                    new_scenes_count = COALESCE(?, new_scenes_count),
                    updated_at = ?,
                    retryable = ?,
                    error_code = ?,
                    manifest_path = COALESCE(?, manifest_path)
                WHERE job_id = ?
                """,
                (
                    state,
                    progress_if_known,
                    message,
                    scene_id,
                    discovered_count,
                    new_scenes_count,
                    now,
                    int(retryable),
                    error_code,
                    manifest_path,
                    job_id,
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
            assert row is not None
            return self._row_to_job(row)

    def get_job(self, job_id: str) -> JobStatus | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
            return self._row_to_job(row) if row is not None else None

    def record_refresh_checkpoint(
        self,
        checkpoint_key: str,
        *,
        state: JobState,
        error_code: str | None = None,
    ) -> None:
        now = datetime.now(UTC).isoformat()
        with self._lock:
            existing = self._conn.execute(
                "SELECT last_successful_at FROM refresh_checkpoints WHERE checkpoint_key = ?",
                (checkpoint_key,),
            ).fetchone()
            last_success = (
                now
                if state in {"ready", "no-new-data"}
                else (existing["last_successful_at"] if existing else None)
            )
            self._conn.execute(
                """
                INSERT INTO refresh_checkpoints (
                    checkpoint_key, last_checked_at, last_successful_at, last_state, last_error_code
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(checkpoint_key) DO UPDATE SET
                    last_checked_at = excluded.last_checked_at,
                    last_successful_at = excluded.last_successful_at,
                    last_state = excluded.last_state,
                    last_error_code = excluded.last_error_code
                """,
                (checkpoint_key, now, last_success, state, error_code),
            )
            self._conn.commit()

    def get_refresh_checkpoint(self, checkpoint_key: str) -> dict[str, str | None] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM refresh_checkpoints WHERE checkpoint_key = ?",
                (checkpoint_key,),
            ).fetchone()
            if row is None:
                return None
            return json.loads(json.dumps(dict(row)))
