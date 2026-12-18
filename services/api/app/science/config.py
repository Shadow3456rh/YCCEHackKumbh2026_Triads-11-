"""Versioned science configuration loader (independent of FastAPI/HTTP)."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[4]
_SCIENCE_CONFIG_PATH = _REPO_ROOT / "configs" / "science.json"


@lru_cache(maxsize=1)
def load_science_config() -> dict[str, Any]:
    """Load versioned spectral thresholds and confounder rules from configs/science.json."""
    return json.loads(_SCIENCE_CONFIG_PATH.read_text(encoding="utf-8"))
