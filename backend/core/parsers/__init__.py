"""Shared parser utilities and lookup helpers for Elnor."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def utc_now_iso() -> str:
    """Return current UTC time formatted as ISO-8601 ending with Z."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_file_lookup(files: list[dict[str, Any]]) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Build relative-path and case-insensitive basename lookup maps for source files."""
    by_rel: dict[str, dict[str, Any]] = {}
    by_name_lower: dict[str, dict[str, Any]] = {}
    for rec in files:
        rel_norm = str(rec["relative_path"]).replace("\\", "/").lstrip("./")
        by_rel[rel_norm.lower()] = rec
        base_lower = Path(rec["filename"]).name.lower()
        by_name_lower.setdefault(base_lower, rec)
    return by_rel, by_name_lower
