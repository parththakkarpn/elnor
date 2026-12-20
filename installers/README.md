# Elnor Desktop Installers

Download and install **Elnor v1.0.0** directly — zero Python, Node.js, or browser setup required:

| Platform | Installer | Size | Direct Download |
| :--- | :--- | :--- | :--- |
| **macOS** *(Apple Silicon `arm64`)* | `Elnor-1.0.0-arm64.dmg` | 239 MB | **[Download for macOS (.dmg)](https://github.com/parththakkarpn/elnor/releases/download/v1.0.0/Elnor-1.0.0-arm64.dmg)** |
| **Windows** *(`x64` Guided Setup)* | `Elnor-Setup-1.0.0-x64.exe` | 223 MB | **[Download for Windows (.exe)](https://github.com/parththakkarpn/elnor/releases/download/v1.0.0/Elnor-Setup-1.0.0-x64.exe)** |

- **All Releases:** [github.com/parththakkarpn/elnor/releases/latest](https://github.com/parththakkarpn/elnor/releases/latest)
- **SHA-256 Checksums:**
  - `Elnor-1.0.0-arm64.dmg`: `6881dbe09c73dc11cf262000b713dbb208015271b0cd3b815cd2ddbfa4feaf46`
  - `Elnor-Setup-1.0.0-x64.exe`: `212b210fde67e588b2593066c35032b6306517ed175a802a51db474a893566b4`

Both installers bundle Elnor's local forensic engine, optical character recognition, speech transcription, PDF/Office preview libraries, and Gemma runner completely offline.

<details>
<summary>Build from source (developers only)</summary>

Binary `.dmg` and `.exe` installers exceed GitHub's 100 MB Git file limit and are distributed via GitHub Releases rather than tracked in Git. To build locally from source:

```bash
cd backend && .venv/bin/python build_engine.py && cd ..
cd frontend && npm install && npm run build && cd ..
cd desktop && npm install && npm run dist:mac   # or npm run dist:win on Windows
```

</details>
