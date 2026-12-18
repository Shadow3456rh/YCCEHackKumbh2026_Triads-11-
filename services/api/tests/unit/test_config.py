"""Unit tests for backend configuration and secret hygiene."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.config import Settings


@pytest.mark.unit
def test_cors_origins_parses_comma_separated_string(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        api_cors_origins="https://a.example, http://localhost:3000 ",
        data_dir=tmp_path,
    )
    assert settings.api_cors_origins == ["https://a.example", "http://localhost:3000"]


@pytest.mark.unit
def test_credentials_configured_reports_booleans_without_leaking_secrets(tmp_path: Path) -> None:
    empty_settings = Settings(
        _env_file=None,
        data_dir=tmp_path,
        earthdata_username="",
        earthdata_password="",
        earthdata_token="",
        planetary_computer_api_key="",
    )
    assert empty_settings.credentials_configured() == {
        "earthdata": False,
        "planetary_computer_key": False,
    }

    token_settings = Settings(
        _env_file=None,
        data_dir=tmp_path,
        earthdata_token="secret-token-value",
        planetary_computer_api_key="pc-key-value",
    )
    creds = token_settings.credentials_configured()
    assert creds == {"earthdata": True, "planetary_computer_key": True}
    assert "secret-token-value" not in repr(creds)
    assert "pc-key-value" not in repr(creds)
