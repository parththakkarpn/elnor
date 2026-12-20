"""Standalone PyInstaller entrypoint for the Elnor FastAPI backend sidecar."""

from __future__ import annotations

import argparse
import multiprocessing
import sys
from pathlib import Path

import uvicorn

if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
    BUNDLE_ROOT = Path(sys._MEIPASS)
else:
    BUNDLE_ROOT = Path(__file__).resolve().parent

if str(BUNDLE_ROOT) not in sys.path:
    sys.path.insert(0, str(BUNDLE_ROOT))

from main import app  # noqa: E402


def main() -> None:
    multiprocessing.freeze_support()
    parser = argparse.ArgumentParser(description="Elnor Local Forensics Engine")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    # Enforce loopback binding even if external caller supplies another interface
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="info")


if __name__ == "__main__":
    main()
