# Elnor Security Architecture

Elnor is engineered for sensitive digital forensics and legal investigations where evidence chain of custody, process isolation, and host safety are non-negotiable. Every architectural layer operates under a zero-trust, local-only execution model.

## 1. Per-Session Cryptographic Auth Token (`X-Elnor-Token`)
- On launch, `desktop/main.js` generates a 32-byte cryptographically random token (`crypto.randomBytes(32).toString('hex')`).
- The token is passed into the bundled `elnor-engine` child process (`ELNOR_API_TOKEN`) and injected exclusively into the sandboxed renderer via `desktop/preload.js` (`contextBridge` sync IPC).
- FastAPI middleware (`elnor_session_auth_middleware` in `backend/main.py`) validates `X-Elnor-Token` on all `/api/*` endpoints (excluding `OPTIONS` and `/api/health`) via constant-time `hmac.compare_digest`. Media playback, preview, and image endpoints require a matching token either in header or query parameter.
- If `elnor-engine` is launched outside Electron without `ELNOR_DEV_MODE=1`, an unknown random boot token blocks all unauthorized local clients.

## 2. Strict Network, CORS & Electron Process Isolation
- `elnor-engine` binds strictly to loopback (`127.0.0.1`), enforced inside both `desktop/main.js` and `backend/engine_entry.py`.
- CORS rules reject wildcard `*` origins and permit only known local origins (`localhost:5173`, `127.0.0.1:5173`, Electron `file://`), disallowing third-party cross-origin cookies/credentials.
- Electron renderer windows run with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict IPC path validation before `shell.showItemInFolder` / `shell.openPath`, disabled external `window.open` navigation, and a strict Content-Security-Policy (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, loopback-scoped `connect-src`/`img-src`/`media-src`).

## 3. Zero Unintended Outbound Requests
- Zero telemetry, analytics, external font CDNs, or third-party inference APIs exist at runtime.
- The only outbound network activity Elnor ever initiates is an explicit user-triggered local Gemma `.gguf` weight download from Hugging Face inside AI Review (which supports byte-range resume and immediate cancel).

## 4. Path Traversal, Zip-Slip, Symlink & Zip-Bomb Defense
- Archive entries are validated against `..`, leading slashes, Windows drive letters, null bytes, and `.resolve().is_relative_to()` containment before writing any byte to disk.
- Symbolic links inside ZIP archives (`0o120000`) are explicitly rejected.
- Both archive metadata headers and real-time chunked extraction streams enforce a **2 GB maximum uncompressed budget** and **100:1 maximum compression ratio** above 1 MB extracted to mitigate spoofed zip bombs.
- All media, universal PDF/DOCX/XLSX preview, and reference document endpoints enforce strict `.resolve().is_relative_to(...)` path containment inside the case evidence directory.

## 5. SQLite, FTS5 & XSS Hardening
- 100% of SQLite database queries use parameterized `?` placeholders—no raw string interpolation of user input.
- FTS5 user search strings are tokenized and quoted safely in `_build_fts_match_expression`, stripping operator syntax so malformed queries cannot trigger SQLite errors or injection.
- DOCX, XLSX, PDF, OCR, and message previews render purely through sanitized React structures with zero `dangerouslySetInnerHTML`.

## 6. Immutable Evidence Preservation & Tamper Detection
- Imported source archives (`.zip`) and Reference Case Documents are hashed with **SHA-256** upon intake and immediately marked read-only (`chmod 0o444`).
- Original archives are never altered in place. Deleting a Case, Source, or Document removes only Elnor's local working database entries while preserving original source ZIPs on your machine.
- Before generating PDF exhibits, Relativity `.rsmf` 2.0 packages, or Excel/CSV workbooks, `fetch_export_bundle` (`backend/core/exporters/__init__.py`) re-computes SHA-256 digests of preserved source archives and halts export (`HTTP 409`) if any byte-level tampering is detected.

## 7. Clean Sanitized Error Handling
- A global FastAPI exception handler catches unexpected failures, logs stack details strictly to local `elnor-engine.log`, and returns structured JSON messages (`500`) without exposing Python stack traces, host paths, or internal symbols to clients.
