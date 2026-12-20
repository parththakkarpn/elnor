# Elnor Desktop Installers

Prebuilt standalone installers are distributed on the **GitHub Releases** page and automatically built by [`.github/workflows/release.yml`](../.github/workflows/release.yml) whenever a version tag (`v*`) is pushed:

- **macOS (Apple Silicon `arm64`):** `Elnor-1.0.0-arm64.dmg`
- **Windows (`x64` NSIS Guided Setup):** `Elnor-Setup-1.0.0-x64.exe`

Both installers package Elnor's local forensic backend, optical character recognition, speech transcription, PDF/Office preview libraries, and Gemma runner completely offline—requiring zero Python, Node, or browser setup.

> Binary `.dmg` and `.exe` installers are excluded from Git commits via `.gitignore`. Build them locally via:
>
> ```bash
> cd backend && .venv/bin/python build_engine.py && cd ..
> cd frontend && npm install && npm run build && cd ..
> cd desktop && npm install && npm run dist:mac   # or npm run dist:win on Windows
> ```
