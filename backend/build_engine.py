"""PyInstaller --onedir bundler for Elnor backend sidecar (elnor-engine)."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
DIST_DIR = BACKEND_DIR / "dist"
BUILD_DIR = BACKEND_DIR / "build"


def build() -> Path:
    sep = ";" if sys.platform.startswith("win") else ":"
    entry_script = BACKEND_DIR / "engine_entry.py"
    demo_voice = BACKEND_DIR / "sample_data" / "demo_voice.wav"

    for old in (DIST_DIR / "elnor-engine", BUILD_DIR):
        if old.exists():
            shutil.rmtree(old, ignore_errors=True)

    pyi_cache = BUILD_DIR / "pyinstaller_cache"
    pyi_cache.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["PYINSTALLER_CONFIG_DIR"] = str(pyi_cache)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        "elnor-engine",
        "--paths",
        str(BACKEND_DIR),
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR),
        "--specpath",
        str(BUILD_DIR),
        "--collect-data",
        "faster_whisper",
        "--collect-data",
        "tzdata",
        "--collect-data",
        "reportlab",
        "--collect-data",
        "rapidocr_onnxruntime",
        "--collect-all",
        "pypdfium2",
        "--collect-all",
        "llama_cpp",
        "--collect-all",
        "fastembed",
        "--collect-submodules",
        "docx",
        "--collect-submodules",
        "lxml",
        "--collect-submodules",
        "openpyxl",
        "--collect-submodules",
        "uvicorn",
        "--collect-submodules",
        "fastapi",
        "--collect-submodules",
        "starlette",
        "--collect-submodules",
        "pydantic",
        "--collect-submodules",
        "ctranslate2",
        "--collect-submodules",
        "onnxruntime",
        "--collect-submodules",
        "rapidocr_onnxruntime",
        "--collect-submodules",
        "pypdf",
        "--collect-submodules",
        "cv2",
        "--collect-submodules",
        "shapely",
        "--collect-submodules",
        "pyclipper",
        "--collect-submodules",
        "faster_whisper",
        "--collect-submodules",
        "av",
        "--collect-submodules",
        "huggingface_hub",
        "--collect-submodules",
        "tokenizers",
        "--collect-submodules",
        "mmh3",
        "--collect-submodules",
        "py_rust_stemmers",
        "--collect-submodules",
        "requests",
        "--hidden-import",
        "multipart",
        "--hidden-import",
        "python_multipart",
        "--hidden-import",
        "email.policy",
    ]

    if demo_voice.is_file():
        cmd.extend(["--add-data", f"{demo_voice}{sep}sample_data"])

    cmd.append(str(entry_script))

    print("[Elnor] Running PyInstaller:", " ".join(cmd))
    subprocess.run(cmd, cwd=str(BACKEND_DIR), env=env, check=True)

    exe_name = "elnor-engine.exe" if sys.platform.startswith("win") else "elnor-engine"
    built_bin = DIST_DIR / "elnor-engine" / exe_name
    if not built_bin.is_file():
        raise FileNotFoundError(f"Expected bundled engine at {built_bin}")
    print(f"[Elnor] Built sidecar successfully: {built_bin}")
    return built_bin


if __name__ == "__main__":
    build()
