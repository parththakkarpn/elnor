<p align="left">
  <img src="frontend/public/elnor-logo.svg" alt="Elnor Strata" width="44" height="44" />
</p>

# Elnor

![License: MIT](https://img.shields.io/badge/License-MIT-18181b.svg)
![Version](https://img.shields.io/badge/Version-1.0.0-18181b.svg)
![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3f3f46.svg)
![100% Local-First](https://img.shields.io/badge/Privacy-100%25%20Local--First-059669.svg)
[![Download v1.0.0](https://img.shields.io/badge/Download-v1.0.0%20(.dmg%20%7C%20.exe)-0969da.svg)](https://github.com/parththakkarpn/elnor/releases/latest)
[![User Manual (PDF)](https://img.shields.io/badge/Docs-User%20Manual%20(PDF)-18181b.svg)](docs/Elnor_User_Manual.pdf)

**Elnor** is a local-first desktop messaging forensics and eDiscovery workstation built for investigators, auditors, and legal teams. It ingests multi-custodian **WhatsApp** (Android & iOS `.txt` + media ZIPs) and **Telegram** (`result.json` ZIPs) archives into unified chronological timelines with automatic optical character recognition, multilingual voice translation, an in-app universal document viewer, customizable Relativity-style coding, optional local Gemma AI triage, and court-ready PDF, Relativity RSMF 2.0, and Excel productions—without transmitting case evidence off your machine.

### Download Elnor v1.0.0 (Standalone Desktop App)

No Python, Node.js, or terminal setup required — download and install directly:

| Platform | Installer | Size | Direct Download |
| :--- | :--- | :--- | :--- |
| **macOS** *(Apple Silicon `arm64`)* | `Elnor-1.0.0-arm64.dmg` | 239 MB | **[Download for macOS (.dmg)](https://github.com/parththakkarpn/elnor/releases/download/v1.0.0/Elnor-1.0.0-arm64.dmg)** |
| **Windows** *(`x64` Guided Setup)* | `Elnor-Setup-1.0.0-x64.exe` | 223 MB | **[Download for Windows (.exe)](https://github.com/parththakkarpn/elnor/releases/download/v1.0.0/Elnor-Setup-1.0.0-x64.exe)** |

All releases & SHA-256 verification digests: **[GitHub Releases (v1.0.0)](https://github.com/parththakkarpn/elnor/releases/latest)** · Documentation: **[Elnor v1.0.0 User Manual (PDF, 15 pages)](docs/Elnor_User_Manual.pdf)**

![Elnor Monochrome Review Workspace](docs/screenshots/01_workspace_overview.png)

---

## Live Workflows

### Review, In-App Preview, Context Jump & Court Export
Search messages, OCR receipts, and transcripts simultaneously (`⌘K`), inspect multi-page PDFs and Excel spreadsheets natively in-app, jump cleanly into full chronological context, copy formatted court citations (`C`), and produce Bates-stamped PDF exhibits.

![Elnor Review, Preview and Export Demo](docs/media/elnor_review_preview_demo.gif)

*[Full 60fps MP4 Recording](docs/media/elnor_review_preview_demo.mp4)*

### Built-In Local Gemma AI Triage & Automatic Reviewer Notes
Enable built-in local Gemma inference on demand, track determinate per-window progress and ETA, inspect `±2` conversational context inline on any finding, and accept suggested tags to auto-populate nuanced, allegation-linked Reviewer Notes.

![Elnor Local Gemma AI Review Demo](docs/media/elnor_local_ai_triage_demo.gif)

*[Full 60fps MP4 Recording](docs/media/elnor_local_ai_triage_demo.mp4)*

---

## Core Capabilities

- **Multi-Custodian Case Hierarchy (`elnor.db`):** Organize matters as **Case → Custodians → Multiple Chat Sources**, switching seamlessly between single streams and a unified cross-custodian chronological timeline.
- **Automatic Media Indexing with Live Progress, ETA & Cancel:** Messages parse immediately so review begins right away while background indexing runs **SHA-256 deduplicated OCR** (`rapidocr-onnxruntime` + `pypdf` + `.xlsx`), **Multilingual Voice Transcription & English Translation** (`faster-whisper`), and **local semantic indexing** with smoothed ETA estimates and cooperative cancellation.
- **Universal In-App Document & Media Previewer:** View high-DPI multi-page PDFs (`pypdfium2`), Word documents (`.docx`), multi-sheet Excel workbooks (`.xlsx`), zoomable images, video/audio, and binary file metadata alongside SHA-256 verification and extracted OCR text—with zero external viewer dependencies.
- **Investigator-First Ergonomics:** Drag-resizable panes (`localStorage` persisted, double-click reset), quiet review progress strip (`All | Coded | Uncoded`), removable active filter chips, **View in Context** with **Back to previous filter / AI Review** navigation, 1-click **Copy Court Citation** (`C`), **Keyboard Shortcuts overlay** (`?`), safe delete confirmations, **12-hour AM/PM** user clocks alongside strict **ISO-8601 UTC** forensic timestamps, and Light/Dark themes.
- **Customizable Coding & Immutable Audit Log:** Start from 1-click templates (*Corporate Fraud*, *Litigation & Privilege*, *Minimal Default*) or define custom groups, selection modes, color dots, and hotkeys. Every coding toggle, bulk edit, note update, AI acceptance, and export records to an append-only audit log.
- **Built-In 1-Click Local Gemma AI Review:** Off by default. Uses contiguous same-session windows grounded against your Case Objective, Numbered Allegations (`A1..An`), Target Entities, and Reference Documents, validates returned message IDs/senders/tags/currency symbols verbatim, previews `±2` surrounding messages, and attaches editable court-ready Reviewer Notes upon acceptance.
- **Court-Defensible Production (`± Context Messages`):**
  - **PDF Exhibit:** A4 Bates-stamped (`ELN01-00001`), Case Brief & Allegations cover page, inline exhibits, extracted OCR/voice transcripts, optional AI & Audit Log appendices, plus a **SHA-256 Hash Manifest & Exception Appendix** structured for **India BSA 2023 s.63** and **US FRE 902(14)**. Source archive SHA-256 integrity is re-verified before export.
  - **Relativity RSMF 2.0:** Valid RFC-5322 `.rsmf` (`X-RSMF-Generator: Elnor`) bundling `rsmf.zip`, `rsmf_manifest.json`, and media.
  - **Excel / CSV:** Multi-sheet `.xlsx` workbook and UTF-8 BOM `.csv` with `Custodian`, `Chat_Source`, and `Context_Window` columns.

---

## Visual Tour

| Feature | Preview |
| :--- | :--- |
| **Live Indexing Progress & ETA** | ![Indexing Progress Popover](docs/screenshots/02_indexing_progress_eta.png) |
| **In-App Multi-Page PDF Preview** | ![Universal PDF Preview](docs/screenshots/03_universal_pdf_preview.png) |
| **In-App Excel & Word Preview** | ![Universal Spreadsheet Preview](docs/screenshots/04_universal_docx_xlsx_preview.png) |
| **Global Search & Filter Chips** | ![Search and Context Jump](docs/screenshots/05_search_context_jump.png) |
| **Coding, Notes & Citation Copy** | ![Inspector Coding and Citation](docs/screenshots/06_inspector_citation_coding.png) |
| **Case Brief, Allegations & Docs** | ![Case Brief and Reference Docs](docs/screenshots/07_case_brief_docs.png) |
| **Local Gemma Review & Context Peek** | ![Local Gemma AI Review](docs/screenshots/08_ai_review_gemma.png) |
| **SHA-256 Integrity Manifest** | ![Integrity Manifest Modal](docs/screenshots/09_integrity_manifest.png) |
| **Court Production Export** | ![Court Export Modal](docs/screenshots/10_export_production.png) |
| **Dark Mode & Shortcut Overlay** | ![Dark Mode and Shortcuts](docs/screenshots/11_dark_mode_shortcuts.png) |

---

## Security & Forensic Architecture

See **[SECURITY.md](SECURITY.md)** for complete details:

- **Per-Session Local Authentication:** Desktop builds generate a cryptographic 32-byte `ELNOR_API_TOKEN` per launch and enforce `X-Elnor-Token` via `hmac.compare_digest` on all `/api/*` routes.
- **Strict Network & Electron Containment:** FastAPI binds strictly to `127.0.0.1`; Electron enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict Content-Security-Policy, and path-contained IPC file reveal/open helpers.
- **Zip-Slip, Path Traversal & Zip-Bomb Defense:** Rejects `..`/absolute/symlink entries, enforces archive limits (`2 GB` / `100:1`), and validates all media and preview file routes via `.resolve().is_relative_to(...)`.
- **Immutable Evidence Storage:** Preserved source ZIP archives are marked read-only (`0o444`) and SHA-256 re-verified on export.

---

## Download Standalone Desktop Installers

Prebuilt installers bundle Elnor's local forensic engine, OCR, speech transcription, PDF/Office previewer, and Gemma AI runner completely offline—requiring zero Python, Node.js, or browser setup ([`installers/README.md`](installers/README.md)):

- **macOS (Apple Silicon `arm64`):** **[`Elnor-1.0.0-arm64.dmg`](https://github.com/parththakkarpn/elnor/releases/download/v1.0.0/Elnor-1.0.0-arm64.dmg)** (239 MB) — open the `.dmg` and drag **Elnor** into **Applications**.
  - SHA-256: `6881dbe09c73dc11cf262000b713dbb208015271b0cd3b815cd2ddbfa4feaf46`
- **Windows (`x64`):** **[`Elnor-Setup-1.0.0-x64.exe`](https://github.com/parththakkarpn/elnor/releases/download/v1.0.0/Elnor-Setup-1.0.0-x64.exe)** (223 MB) — run the guided setup wizard.
  - SHA-256: `212b210fde67e588b2593066c35032b6306517ed175a802a51db474a893566b4`

Browse all versions on **[GitHub Releases](https://github.com/parththakkarpn/elnor/releases/latest)** or read the **[Elnor v1.0.0 User Manual (PDF)](docs/Elnor_User_Manual.pdf)**.

---

## Repository Structure

```text
.
├── backend/        # FastAPI forensic engine, parsers, OCR, Whisper, Gemma AI, previewer, exporters & pytest suite
├── frontend/       # React + TypeScript + Tailwind + Framer Motion monochrome UI & Strata logo assets
├── desktop/        # Hardened Electron desktop shell, splash screen & electron-builder config (.dmg / .exe)
├── scripts/        # Local developer launch scripts (start.sh / start.bat)
├── installers/     # Direct desktop installer download links & release packaging instructions
├── docs/           # User Manual PDF (Elnor_User_Manual.pdf), screenshots (docs/screenshots/) & demos (docs/media/)
├── SECURITY.md     # Forensic security architecture & threat model
└── LICENSE         # MIT License
```

---

## Build Desktop Installers from Source

```bash
# 1. Freeze Python forensic engine (elnor-engine)
cd backend && .venv/bin/python build_engine.py && cd ..

# 2. Build Vite frontend bundle
cd frontend && npm install && npm run build && cd ..

# 3. Package Electron standalone installer
cd desktop && npm install
npm run dist:mac   # outputs desktop/dist/Elnor-1.0.0-arm64.dmg
npm run dist:win   # (on Windows) outputs desktop/dist/Elnor-Setup-1.0.0-x64.exe
```

---

## Local Development Quickstart

```bash
# macOS / Linux (sets ELNOR_DEV_MODE=1 for local browser testing + starts Vite)
./scripts/start.sh

# Windows
scripts\start.bat
```

Open `http://127.0.0.1:5173` in Chrome and click **`+ New Case`** or **`Load Demo Case`**.

### Environment Variables & Tests

- `ELNOR_DATA_DIR`: Directory storing `elnor.db`, read-only source archives, reference docs, and downloaded Gemma GGUF models.
- `ELNOR_MODELS_DIR`: Optional override for local OCR, speech, semantic index, and Gemma model directories.
- `ELNOR_DEV_MODE=1`: Allows unauthenticated local browser dev access without the Electron sidecar token (packaged desktop builds always enforce per-session tokens).

```bash
# Run full automated backend test suite
backend/.venv/bin/pytest -v backend/tests/test_core.py backend/tests/test_exporters.py
```

---

## License

Released under the [MIT License](LICENSE).
