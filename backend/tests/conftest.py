"""Pytest fixtures and import path setup for Elnor backend tests."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from db import init_db  # noqa: E402
from main import app  # noqa: E402

TEST_SESSION_TOKEN = "elnor-pytest-session-token-9f8e7d6c5b4a3210"


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Isolate SQLite DB, case storage, and enforce X-Elnor-Token authentication."""
    data_dir = tmp_path / "data"
    models_cache = Path.home() / ".cache" / "elnor_test_models"
    models_cache.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("ELNOR_DATA_DIR", str(data_dir))
    monkeypatch.setenv("ELNOR_MODELS_DIR", str(models_cache))
    monkeypatch.setenv("ELNOR_API_TOKEN", TEST_SESSION_TOKEN)
    monkeypatch.delenv("ELNOR_DEV_MODE", raising=False)
    init_db()
    return data_dir


@pytest.fixture()
def client(isolated_env: Path) -> TestClient:
    """Provide an authenticated FastAPI TestClient backed by an isolated temp database."""
    with TestClient(app, headers={"X-Elnor-Token": TEST_SESSION_TOKEN}) as test_client:
        yield test_client
