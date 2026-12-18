"""Configuration loading for SpectraEarth API without exposing secrets."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_REPO_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_DATA_DIR = _REPO_ROOT / "datasets"


class Settings(BaseSettings):
    """Runtime settings loaded from environment variables or root .env file."""

    model_config = SettingsConfigDict(
        env_file=(_REPO_ROOT / ".env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "SpectraEarth API"
    app_version: str = "0.1.0"
    pipeline_version: str = "0.1.1-ingestion"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    api_cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )
    data_dir: Path = _DEFAULT_DATA_DIR
    refresh_interval_seconds: int = 3600
    max_aoi_bbox_span_deg: float = 5.0
    max_search_window_days: int = 730

    earthdata_username: str | None = None
    earthdata_password: str | None = None
    earthdata_token: str | None = None
    planetary_computer_api_key: str | None = None

    @field_validator("api_cors_origins", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value: object) -> list[str]:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        if isinstance(value, list):
            return [str(origin).strip() for origin in value if str(origin).strip()]
        return ["http://localhost:3000", "http://127.0.0.1:3000"]

    @field_validator("data_dir", mode="before")
    @classmethod
    def _resolve_data_dir(cls, value: object) -> Path:
        raw = Path(str(value)) if value else _DEFAULT_DATA_DIR
        if not raw.is_absolute():
            return (_REPO_ROOT / "services" / "api" / raw).resolve()
        return raw.resolve()

    def credentials_configured(self) -> dict[str, bool]:
        """Return boolean credential presence only; never expose secret values."""
        has_earthdata = bool(
            (self.earthdata_token and self.earthdata_token.strip())
            or (
                self.earthdata_username
                and self.earthdata_username.strip()
                and self.earthdata_password
                and self.earthdata_password.strip()
            )
        )
        has_pc_key = bool(
            self.planetary_computer_api_key and self.planetary_computer_api_key.strip()
        )
        return {
            "earthdata": has_earthdata,
            "planetary_computer_key": has_pc_key,
        }


def get_settings() -> Settings:
    """Create a Settings instance from the current environment."""
    return Settings()
