"""Searchable multilingual image & PDF OCR pipeline with SHA-256 deduplication and parallel execution."""

from __future__ import annotations

import base64
import io
import logging
import mimetypes
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Callable, Literal

from fastapi import BackgroundTasks
from PIL import Image as PILImage
from pypdf import PdfReader

from core.parsers import utc_now_iso
from db import db_session, get_models_dir, sync_message_fts

logger = logging.getLogger(__name__)

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff"}
DOC_TEXT_EXTENSIONS = {".txt", ".md", ".csv", ".json", ".log"}

OcrLangPack = Literal["auto", "hindi", "arabic", "cjk"]

OCR_LANGUAGE_PACKS: dict[str, dict[str, str]] = {
    "auto": {"label": "Auto / English + Latin", "repo": "bundled"},
    "hindi": {"label": "Hindi / Devanagari + English", "repo": "monkt/paddleocr-onnx", "sub": "hindi"},
    "arabic": {"label": "Arabic + English", "repo": "monkt/paddleocr-onnx", "sub": "arabic"},
    "cjk": {"label": "CJK + English", "repo": "bundled"},
}

_status_lock = threading.Lock()
_OCR_STATUS: dict[str, dict[str, Any]] = {}

_thread_local = threading.local()
_download_lock = threading.Lock()


def get_ocr_models_dir() -> Path:
    d = get_models_dir() / "ocr"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_ocr_status(case_id: str) -> dict[str, Any]:
    with _status_lock:
        raw = _OCR_STATUS.get(case_id)
        if raw is None:
            return {
                "status": "idle",
                "lang_pack": "auto",
                "deep_vision_ocr": False,
                "completed": 0,
                "total": 0,
                "percent": 0,
                "dedup_skipped": 0,
                "current_file": None,
                "error": None,
            }
        return dict(raw)


def _set_ocr_status(case_id: str, **fields: Any) -> dict[str, Any]:
    with _status_lock:
        curr = _OCR_STATUS.get(
            case_id,
            {
                "status": "idle",
                "lang_pack": "auto",
                "deep_vision_ocr": False,
                "completed": 0,
                "total": 0,
                "percent": 0,
                "dedup_skipped": 0,
                "current_file": None,
                "error": None,
            },
        )
        curr.update(fields)
        total = int(curr.get("total") or 0)
        comp = int(curr.get("completed") or 0)
        if curr.get("status") == "completed":
            curr["percent"] = 100
        elif total > 0:
            curr["percent"] = max(3 if curr.get("status") == "running" else 0, min(99, int(round(100.0 * comp / total))))
        else:
            curr["percent"] = 0
        _OCR_STATUS[case_id] = curr
        return dict(curr)


def _ensure_language_pack_files(lang_pack: str) -> tuple[str | None, str | None, str | None]:
    """Download/cache ONNX detection, recognition, and dictionary files for non-bundled scripts."""
    if lang_pack not in {"hindi", "arabic"}:
        return None, None, None

    pack_dir = get_ocr_models_dir() / lang_pack
    det_local = pack_dir / "det.onnx"
    rec_local = pack_dir / "rec.onnx"
    dict_local = pack_dir / "dict.txt"

    if det_local.is_file() and rec_local.is_file() and dict_local.is_file():
        return str(det_local), str(rec_local), str(dict_local)

    with _download_lock:
        if det_local.is_file() and rec_local.is_file() and dict_local.is_file():
            return str(det_local), str(rec_local), str(dict_local)

        pack_dir.mkdir(parents=True, exist_ok=True)
        from huggingface_hub import hf_hub_download

        det_dl = hf_hub_download(
            repo_id="monkt/paddleocr-onnx",
            filename="detection/v3/det.onnx",
            local_dir=str(pack_dir),
        )
        rec_dl = hf_hub_download(
            repo_id="monkt/paddleocr-onnx",
            filename=f"languages/{lang_pack}/rec.onnx",
            local_dir=str(pack_dir),
        )
        dict_dl = hf_hub_download(
            repo_id="monkt/paddleocr-onnx",
            filename=f"languages/{lang_pack}/dict.txt",
            local_dir=str(pack_dir),
        )
        return str(det_dl), str(rec_dl), str(dict_dl)


def _get_thread_ocr_engine(lang_pack: str = "auto") -> Any:
    """Return a thread-local RapidOCR instance for safe parallel execution."""
    engines: dict[str, Any] = getattr(_thread_local, "engines", None)
    if engines is None:
        engines = {}
        _thread_local.engines = engines

    if lang_pack in engines:
        return engines[lang_pack]

    from rapidocr_onnxruntime import RapidOCR

    if lang_pack in {"hindi", "arabic"}:
        det_p, rec_p, dict_p = _ensure_language_pack_files(lang_pack)
        engine = RapidOCR(
            det_model_path=det_p,
            rec_model_path=rec_p,
            rec_keys_path=dict_p,
        )
    else:
        engine = RapidOCR()

    engines[lang_pack] = engine
    return engine


def _run_rapidocr_on_bytes(img_bytes: bytes, lang_pack: str = "auto") -> tuple[str, float]:
    """Run RapidOCR on raw image bytes and return (extracted_text, mean_confidence)."""
    # Validate image integrity with Pillow first so corrupt images fail explicitly.
    with PILImage.open(io.BytesIO(img_bytes)) as pil_img:
        pil_img.verify()

    engine = _get_thread_ocr_engine(lang_pack)
    result, _ = engine(img_bytes)
    if not result:
        return "", 0.0

    lines: list[str] = []
    scores: list[float] = []
    for item in result:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            # RapidOCR returns [box, text, score] or [box, (text, score)]
            if len(item) >= 3 and isinstance(item[1], str):
                text = item[1].strip()
                score = float(item[2]) if item[2] is not None else 0.0
            elif isinstance(item[1], (list, tuple)) and len(item[1]) >= 2:
                text = str(item[1][0]).strip()
                score = float(item[1][1])
            else:
                continue
            if text:
                lines.append(text)
                scores.append(score)

    mean_conf = (sum(scores) / len(scores)) if scores else 0.0
    return "\n".join(lines), mean_conf


def _maybe_deep_vision_ocr(img_bytes: bytes, mime_type: str = "image/png") -> str | None:
    """Optional Deep Vision OCR escalation via local GGUF vision model (GLM-OCR or Gemma)."""
    models_dir = get_models_dir()
    candidates = [
        ("GLM-OCR-Q8_0.gguf", "mmproj-GLM-OCR-Q8_0.gguf"),
        ("google_gemma-3-4b-it-Q4_K_M.gguf", "mmproj-google_gemma-3-4b-it-f16.gguf"),
        ("gemma-4-12b-it-Q4_K_M.gguf", "mmproj-gemma-4-12b-it-f16.gguf"),
    ]
    found_pair: tuple[Path, Path] | None = None
    for model_name, mmproj_name in candidates:
        mp = models_dir / model_name
        pp = models_dir / mmproj_name
        if mp.is_file() and pp.is_file():
            found_pair = (mp, pp)
            break

    if found_pair is None:
        return None

    model_path, mmproj_path = found_pair
    from llama_cpp import Llama
    from llama_cpp.llama_chat_format import Gemma4ChatHandler, MTMDChatHandler

    b64 = base64.b64encode(img_bytes).decode("ascii")
    data_uri = f"data:{mime_type};base64,{b64}"

    handler_cls = Gemma4ChatHandler if "gemma-4" in model_path.name.lower() else MTMDChatHandler
    chat_handler = handler_cls(clip_model_path=str(mmproj_path), verbose=False)
    llm = Llama(
        model_path=str(model_path),
        chat_handler=chat_handler,
        n_ctx=4096,
        n_gpu_layers=-1,
        verbose=False,
    )
    resp = llm.create_chat_completion(
        messages=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            "Extract all visible text, numbers, stamps, tables, and handwriting "
                            "from this document image accurately as clean plain text/Markdown."
                        ),
                    },
                    {"type": "image_url", "image_url": {"url": data_uri}},
                ],
            }
        ],
        max_tokens=1024,
        temperature=0.0,
    )
    content = resp["choices"][0]["message"]["content"]
    return str(content).strip() if content else None


def extract_text_from_file(
    file_path: Path,
    lang_pack: str = "auto",
    deep_vision_ocr: bool = False,
) -> tuple[str, float]:
    """Extract text from an image, PDF (text + scanned embedded images), DOCX, or plain text file."""
    if not file_path.is_file():
        raise FileNotFoundError(f"File '{file_path.name}' missing on disk.")
    if file_path.stat().st_size == 0:
        raise ValueError(f"File '{file_path.name}' is zero bytes.")

    ext = file_path.suffix.lower()

    if ext in DOC_TEXT_EXTENSIONS:
        return file_path.read_text(encoding="utf-8", errors="replace").strip(), 1.0

    if ext == ".docx":
        with zipfile.ZipFile(file_path, "r") as zf:
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        paragraphs: list[str] = []
        for p in root.iter():
            if p.tag.endswith("}p"):
                texts = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                if texts:
                    paragraphs.append("".join(texts))
        return "\n".join(paragraphs).strip(), 1.0

    if ext in {".xlsx", ".xlsm"}:
        from openpyxl import load_workbook

        wb = load_workbook(str(file_path), data_only=True, read_only=True)
        lines: list[str] = []
        try:
            for sname in wb.sheetnames[:10]:
                ws = wb[sname]
                lines.append(f"[Sheet: {sname}]")
                for row in ws.iter_rows(max_row=250, values_only=True):
                    vals = [str(v).strip() for v in row[:20] if v is not None and str(v).strip()]
                    if vals:
                        lines.append(" | ".join(vals))
        finally:
            wb.close()
        return "\n".join(lines).strip(), 1.0

    if ext == ".pdf":
        reader = PdfReader(str(file_path))
        page_texts: list[str] = []
        for page in reader.pages:
            txt = (page.extract_text() or "").strip()
            if txt:
                page_texts.append(txt)

        joined = "\n\n".join(page_texts).strip()
        if len(joined) >= 25:
            return joined, 0.99

        # Scanned PDF fallback: OCR embedded raster images on each page
        ocr_chunks: list[str] = []
        confs: list[float] = []
        for page in reader.pages:
            for img_obj in getattr(page, "images", []):
                try:
                    t, c = _run_rapidocr_on_bytes(img_obj.data, lang_pack=lang_pack)
                    if t:
                        ocr_chunks.append(t)
                        confs.append(c)
                except Exception:
                    continue
        if ocr_chunks:
            return "\n\n".join(ocr_chunks).strip(), (sum(confs) / len(confs)) if confs else 0.7
        return joined, 0.0

    if ext in IMAGE_EXTENSIONS:
        raw_bytes = file_path.read_bytes()
        text, conf = _run_rapidocr_on_bytes(raw_bytes, lang_pack=lang_pack)
        if deep_vision_ocr and (conf < 0.70 or len(text.strip()) < 12):
            mime = mimetypes.guess_type(file_path.name)[0] or "image/png"
            try:
                vision_text = _maybe_deep_vision_ocr(raw_bytes, mime_type=mime)
                if vision_text:
                    merged = vision_text if not text else f"{text}\n\n[Deep Vision OCR]\n{vision_text}"
                    return merged, max(conf, 0.92)
            except Exception as exc:
                logger.warning("Deep Vision OCR fallback error on %s: %s", file_path.name, exc)
        return text, conf

    raise ValueError(f"Unsupported OCR file extension '{ext}'.")


def is_ocr_candidate(filename: str | None) -> bool:
    if not filename:
        return False
    ext = Path(filename).suffix.lower()
    return ext in IMAGE_EXTENSIONS or ext in {".pdf", ".docx", ".xlsx", ".xlsm"}


def _record_ocr_exception(
    case_id: str,
    evidence_source_id: str,
    message_seq: int | None,
    filename: str | None,
    detail: str,
) -> None:
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO exceptions (
                case_id, evidence_source_id, code, severity, message_seq,
                filename, detail, raw_line, logged_utc
            ) VALUES (?, ?, 'OCR_ERROR', 'WARNING', ?, ?, ?, NULL, ?)
            """,
            (case_id, evidence_source_id, message_seq, filename, detail, utc_now_iso()),
        )
        conn.execute(
            """
            UPDATE evidence_sources
            SET total_exceptions = (
                SELECT COUNT(*) FROM exceptions WHERE evidence_source_id = ?
            )
            WHERE id = ?
            """,
            (evidence_source_id, evidence_source_id),
        )


def process_case_document_ocr(
    case_id: str, doc_id: str, lang_pack: str = "auto", deep_vision_ocr: bool = False
) -> None:
    """Extract text / OCR for a Reference Case Document."""
    with db_session() as conn:
        row = conn.execute(
            "SELECT * FROM case_documents WHERE id = ? AND case_id = ?",
            (doc_id, case_id),
        ).fetchone()
        if row is None:
            return
        file_path = Path(row["file_path"])
        conn.execute(
            "UPDATE case_documents SET ocr_status = 'running', ocr_error = NULL WHERE id = ?",
            (doc_id,),
        )

    try:
        text, _ = extract_text_from_file(
            file_path, lang_pack=lang_pack, deep_vision_ocr=deep_vision_ocr
        )
        with db_session() as conn:
            conn.execute(
                "UPDATE case_documents SET extracted_text = ?, ocr_status = 'completed' WHERE id = ?",
                (text or "[No text detected]", doc_id),
            )
    except Exception as exc:
        logger.warning("Reference doc OCR error (%s): %s", doc_id, exc)
        with db_session() as conn:
            conn.execute(
                "UPDATE case_documents SET ocr_status = 'error', ocr_error = ? WHERE id = ?",
                (str(exc), doc_id),
            )


def run_case_ocr_job(
    case_id: str,
    lang_pack: str = "auto",
    deep_vision_ocr: bool = False,
    cancel_event: threading.Event | None = None,
    on_unit_done: Callable[[float, float], None] | None = None,
) -> None:
    """Run parallel, SHA-256 deduplicated OCR across all image/PDF attachments and case docs."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT m.id, m.evidence_source_id, m.seq_num, m.attachment_name,
                   m.attachment_rel_path, m.attachment_sha256, m.ocr_text, es.extracted_dir
            FROM messages m
            INNER JOIN evidence_sources es ON es.id = m.evidence_source_id
            WHERE m.case_id = ?
              AND m.attachment_missing = 0
              AND m.attachment_rel_path IS NOT NULL
            ORDER BY m.timestamp_utc ASC, m.seq_num ASC
            """,
            (case_id,),
        ).fetchall()

        doc_rows = conn.execute(
            "SELECT id, filename FROM case_documents WHERE case_id = ? AND ocr_status != 'completed'",
            (case_id,),
        ).fetchall()

    candidates = [dict(r) for r in rows if is_ocr_candidate(r["attachment_name"])]
    pending_docs = [dict(d) for d in doc_rows]
    total = len(candidates) + len(pending_docs)

    if total == 0:
        _set_ocr_status(
            case_id,
            status="completed",
            lang_pack=lang_pack,
            deep_vision_ocr=deep_vision_ocr,
            completed=0,
            total=0,
            dedup_skipped=0,
            current_file=None,
            error=None,
        )
        return

    _set_ocr_status(
        case_id,
        status="running",
        lang_pack=lang_pack,
        deep_vision_ocr=deep_vision_ocr,
        completed=0,
        total=total,
        dedup_skipped=0,
        current_file=candidates[0]["attachment_name"] if candidates else pending_docs[0]["filename"],
        error=None,
    )

    # Pre-warm selected language pack upfront so parallel workers don't collide on download
    effective_pack = lang_pack
    pack_warning: str | None = None
    if lang_pack in {"hindi", "arabic"}:
        try:
            _ensure_language_pack_files(lang_pack)
        except Exception as exc:
            pack_warning = (
                f"OCR language pack '{lang_pack}' could not be downloaded ({exc}); "
                "using bundled multilingual Latin/CJK OCR."
            )
            logger.warning(pack_warning)
            effective_pack = "auto"

    # Deduplicate by attachment_sha256: only compute OCR once per unique file hash
    sha_cache: dict[str, str] = {}
    unique_jobs: list[dict[str, Any]] = []
    duplicate_jobs: list[dict[str, Any]] = []

    if effective_pack == "auto" and not deep_vision_ocr:
        for msg in candidates:
            sha = msg.get("attachment_sha256")
            if msg.get("ocr_text") and sha and sha not in sha_cache:
                sha_cache[sha] = msg["ocr_text"]

    seen_hashes: set[str] = set()
    for msg in candidates:
        sha = msg.get("attachment_sha256")
        if sha and (sha in sha_cache or sha in seen_hashes):
            duplicate_jobs.append(msg)
        else:
            if sha:
                seen_hashes.add(sha)
            unique_jobs.append(msg)

    completed = 0
    dedup_skipped = 0
    errors_seen: list[str] = []
    if pack_warning:
        errors_seen.append(pack_warning)

    def _worker(job: dict[str, Any]) -> tuple[dict[str, Any], str | None, str | None, float]:
        t0 = time.monotonic()
        fname = job["attachment_name"]
        try:
            root = Path(job["extracted_dir"]).resolve()
            fpath = (root / job["attachment_rel_path"]).resolve()
            if not fpath.is_relative_to(root):
                raise PermissionError(f"Path traversal blocked for '{fname}'.")
            text, _ = extract_text_from_file(
                fpath, lang_pack=effective_pack, deep_vision_ocr=deep_vision_ocr
            )
            return job, text or "[No text detected]", None, time.monotonic() - t0
        except Exception as exc:
            return job, None, str(exc), time.monotonic() - t0

    pool = ThreadPoolExecutor(max_workers=2)
    cancelled = False
    try:
        future_map = {pool.submit(_worker, job): job for job in unique_jobs}
        for fut in as_completed(future_map):
            if cancel_event is not None and cancel_event.is_set():
                cancelled = True
                break
            job, text, err, dur = fut.result()
            fname = job["attachment_name"]
            _set_ocr_status(case_id, current_file=fname)
            if err is not None:
                detail = f"OCR failed for '{fname}': {err}"
                errors_seen.append(detail)
                _record_ocr_exception(
                    case_id=case_id,
                    evidence_source_id=job["evidence_source_id"],
                    message_seq=job["seq_num"],
                    filename=fname,
                    detail=detail,
                )
            else:
                if job.get("attachment_sha256") and text is not None:
                    sha_cache[job["attachment_sha256"]] = text
                with db_session() as conn:
                    conn.execute(
                        "UPDATE messages SET ocr_text = ? WHERE id = ?",
                        (text, job["id"]),
                    )
                    sync_message_fts(conn, job["id"])
            completed += 1
            _set_ocr_status(case_id, completed=completed)
            if on_unit_done is not None:
                on_unit_done(1.0, dur)
    finally:
        pool.shutdown(wait=not cancelled, cancel_futures=cancelled)

    if cancelled:
        _set_ocr_status(case_id, status="cancelled", current_file=None, error=None)
        return

    # Apply deduplicated cached OCR text across identical forwarded attachments
    for dup in duplicate_jobs:
        if cancel_event is not None and cancel_event.is_set():
            _set_ocr_status(case_id, status="cancelled", current_file=None, error=None)
            return
        sha = dup.get("attachment_sha256")
        cached_txt = sha_cache.get(sha or "")
        if cached_txt is not None:
            with db_session() as conn:
                conn.execute(
                    "UPDATE messages SET ocr_text = ? WHERE id = ?",
                    (cached_txt, dup["id"]),
                )
                sync_message_fts(conn, dup["id"])
            dedup_skipped += 1
        completed += 1
        _set_ocr_status(case_id, completed=completed, dedup_skipped=dedup_skipped)
        if on_unit_done is not None:
            on_unit_done(1.0, 0.01)

    # Process any pending reference documents
    for doc in pending_docs:
        if cancel_event is not None and cancel_event.is_set():
            _set_ocr_status(case_id, status="cancelled", current_file=None, error=None)
            return
        t0 = time.monotonic()
        _set_ocr_status(case_id, current_file=doc["filename"])
        process_case_document_ocr(
            case_id, doc["id"], lang_pack=effective_pack, deep_vision_ocr=deep_vision_ocr
        )
        completed += 1
        _set_ocr_status(case_id, completed=completed)
        if on_unit_done is not None:
            on_unit_done(1.0, time.monotonic() - t0)

    _set_ocr_status(
        case_id,
        status="completed",
        completed=completed,
        total=total,
        dedup_skipped=dedup_skipped,
        current_file=None,
        error=errors_seen[0] if errors_seen else None,
    )


def enqueue_ocr_job(
    case_id: str,
    background_tasks: BackgroundTasks,
    lang_pack: str = "auto",
    deep_vision_ocr: bool = False,
) -> dict[str, Any]:
    curr = get_ocr_status(case_id)
    if curr["status"] == "running":
        return curr

    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise KeyError(f"Case '{case_id}' not found.")
        rows = conn.execute(
            """
            SELECT attachment_name
            FROM messages
            WHERE case_id = ? AND attachment_missing = 0 AND attachment_rel_path IS NOT NULL
            """,
            (case_id,),
        ).fetchall()
        doc_count = conn.execute(
            "SELECT COUNT(*) AS cnt FROM case_documents WHERE case_id = ? AND ocr_status != 'completed'",
            (case_id,),
        ).fetchone()["cnt"]

    total = sum(1 for r in rows if is_ocr_candidate(r["attachment_name"])) + int(doc_count)
    if total == 0:
        return _set_ocr_status(
            case_id,
            status="completed",
            lang_pack=lang_pack,
            deep_vision_ocr=deep_vision_ocr,
            completed=0,
            total=0,
            dedup_skipped=0,
            current_file=None,
            error=None,
        )

    st = _set_ocr_status(
        case_id,
        status="running",
        lang_pack=lang_pack,
        deep_vision_ocr=deep_vision_ocr,
        completed=0,
        total=total,
        dedup_skipped=0,
        current_file=None,
        error=None,
    )
    background_tasks.add_task(run_case_ocr_job, case_id, lang_pack, deep_vision_ocr)
    return st
