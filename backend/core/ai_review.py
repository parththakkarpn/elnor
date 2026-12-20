"""Zero-setup Gemma-only Local AI Review (Hybrid BM25 + Semantic RRF) for Elnor."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from fastapi import BackgroundTasks

from core.coding import apply_tag_respecting_schema, list_case_coding_schemas
from core.parsers import utc_now_iso
from core.progress import ByteRateTracker, EtaTracker
from db import db_session, get_models_dir, log_audit_event, sync_message_fts
from models import (
    AiFindingOut,
    AiModelOption,
    AiStatusResponse,
    AiSummaryOut,
)

logger = logging.getLogger(__name__)

EMBED_MODEL_ID = "BAAI/bge-small-en-v1.5"
EMBED_DIM = 384

AI_MODELS: dict[str, dict[str, str]] = {
    "gemma-3-4b-it": {
        "label": "Gemma 3 4B · Fast Local Review (~2.5 GB)",
        "size_label": "~2.5 GB",
        "filename": "google_gemma-3-4b-it-Q4_K_M.gguf",
        "url": "https://huggingface.co/bartowski/google_gemma-3-4b-it-GGUF/resolve/main/google_gemma-3-4b-it-Q4_K_M.gguf",
    },
    "gemma-4-12b": {
        "label": "Gemma 4 12B · Deep Local Review (~7.5 GB)",
        "size_label": "~7.5 GB",
        "filename": "gemma-4-12b-it-Q4_K_M.gguf",
        "url": "https://huggingface.co/unsloth/gemma-4-12b-it-GGUF/resolve/main/gemma-4-12b-it-Q4_K_M.gguf",
    },
}

FORENSIC_TRIAGE_KEYWORDS = [
    "invoice",
    "split",
    "challan",
    "backdate",
    "backdated",
    "threshold",
    "approval",
    "cfo",
    "audit",
    "upi",
    "utr",
    "cash",
    "kickback",
    "facilitation",
    "consulting",
    "retainer",
    "delete",
    "clear",
    "override",
    "lakh",
    "crore",
    "payment",
    "transfer",
    "vendor",
    "receipt",
]

FORENSIC_CUE_RE = re.compile(
    r"(?:\b(?:invoice|split|challan|backdat\w*|threshold|approval|cfo|utr|upi|kickback|facilitation|retainer|delete|override|lakh|crore)\b|[₹$€]|\bINR\b|\b\d{1,3}(?:,\d{2,3}){1,3}\b)",
    re.IGNORECASE,
)

FILLER_ACK_RE = re.compile(
    r"^(?:ok(?:ay)?|k|yes|yeah|yep|yup|no\s*problem|sure|thanks|thank\s*you|let\s*me\s*check|noted|done|got\s*it|alright|fine|hello|hi|good\s*morning|good\s*evening|sorry)[\s.!?,]*$",
    re.IGNORECASE,
)

FINDINGS_JSON_SCHEMA = {
    "type": "object",
    "properties": {
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "message_id": {"type": "integer"},
                    "sender": {"type": "string"},
                    "allegation_id": {"type": "string"},
                    "stance": {
                        "type": "string",
                        "enum": ["Supports", "Contradicts", "Contextual"],
                    },
                    "relevance": {"type": "string", "enum": ["high", "medium", "low"]},
                    "suggested_tag": {"type": ["string", "null"]},
                    "rationale": {"type": "string"},
                    "suggested_note": {"type": "string"},
                },
                "required": ["message_id", "relevance", "rationale", "suggested_note"],
            },
        }
    },
    "required": ["findings"],
}

MAX_SESSION_GAP_SECONDS = 6 * 3600  # Break windows across >6h time gaps
MAX_FOCUSED_WINDOWS = 12
SESSION_WINDOW_SIZE = 12

_status_lock = threading.Lock()
_AI_STATUS: dict[str, dict[str, Any]] = {}
_CANCEL_FLAGS: dict[str, threading.Event] = {}

_llm_lock = threading.Lock()
_loaded_llm: tuple[str, Any] | None = None

_embed_lock = threading.Lock()
_embedder_instance: Any = None
_embedder_failed_offline: bool = False


def _get_cancel_event(case_id: str) -> threading.Event:
    with _status_lock:
        ev = _CANCEL_FLAGS.get(case_id)
        if ev is None:
            ev = threading.Event()
            _CANCEL_FLAGS[case_id] = ev
        return ev


def cancel_ai_review(case_id: str) -> AiStatusResponse:
    ev = _get_cancel_event(case_id)
    ev.set()
    with _status_lock:
        curr = _AI_STATUS.get(case_id)
        if curr and curr["status"] in {"downloading", "running"}:
            curr["current_stage"] = "Cancelling…"
    return get_ai_status(case_id)


def _list_model_options() -> list[AiModelOption]:
    models_dir = get_models_dir()
    out: list[AiModelOption] = []
    for mid, meta in AI_MODELS.items():
        fpath = models_dir / meta["filename"]
        installed = fpath.is_file() and fpath.stat().st_size > 1024 * 1024
        out.append(
            AiModelOption(
                id=mid,
                label=meta["label"],
                size_label=meta["size_label"],
                filename=meta["filename"],
                installed=installed,
                file_size_bytes=fpath.stat().st_size if fpath.is_file() else 0,
            )
        )
    return out


def _set_ai_status(case_id: str, **fields: Any) -> None:
    with _status_lock:
        curr = _AI_STATUS.get(
            case_id,
            {
                "status": "idle",
                "triage_mode": "smart",
                "model_id": "gemma-3-4b-it",
                "downloaded_bytes": 0,
                "total_bytes": 0,
                "download_speed_bps": None,
                "windows_completed": 0,
                "windows_total": 0,
                "findings_so_far": 0,
                "percent": 0,
                "eta_seconds": None,
                "current_stage": None,
                "error": None,
            },
        )
        curr.update(fields)
        _AI_STATUS[case_id] = curr


def get_ai_status(case_id: str) -> AiStatusResponse:
    models = _list_model_options()
    with _status_lock:
        raw = dict(
            _AI_STATUS.get(
                case_id,
                {
                    "status": "idle",
                    "triage_mode": "smart",
                    "model_id": "gemma-3-4b-it",
                    "downloaded_bytes": 0,
                    "total_bytes": 0,
                    "download_speed_bps": None,
                    "windows_completed": 0,
                    "windows_total": 0,
                    "findings_so_far": 0,
                    "percent": 0,
                    "eta_seconds": None,
                    "current_stage": None,
                    "error": None,
                },
            )
        )

    model_id = raw.get("model_id", "gemma-3-4b-it")
    installed = any(m.id == model_id and m.installed for m in models)

    with db_session() as conn:
        sum_row = conn.execute(
            "SELECT * FROM ai_summaries WHERE case_id = ?", (case_id,)
        ).fetchone()
        summary = AiSummaryOut(**dict(sum_row)) if sum_row else None

        f_rows = conn.execute(
            """
            SELECT af.*, m.sender, m.timestamp_local, m.body
            FROM ai_findings af
            INNER JOIN messages m ON m.id = af.message_id
            WHERE af.case_id = ?
            ORDER BY CASE af.relevance WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                     af.message_seq ASC, af.id ASC
            """,
            (case_id,),
        ).fetchall()
        findings = [
            AiFindingOut(
                id=r["id"],
                case_id=r["case_id"],
                message_id=r["message_id"],
                message_seq=r["message_seq"],
                source_label=r["source_label"],
                sender=r["sender"],
                timestamp_local=r["timestamp_local"],
                body_preview=(r["body"] or "")[:220],
                allegation_id=r["allegation_id"] or "",
                stance=r["stance"] or "Contextual",
                relevance=r["relevance"],
                suggested_tag=r["suggested_tag"],
                rationale=r["rationale"],
                suggested_note=(r["suggested_note"] if "suggested_note" in r.keys() else "") or "",
                status=r["status"],
                created_utc=r["created_utc"],
            )
            for r in f_rows
        ]

    if raw["status"] == "idle" and (summary is not None or findings):
        raw["status"] = "completed"
        raw["findings_so_far"] = len(findings)
        raw["percent"] = 100

    pct = int(raw.get("percent") or 0)
    if raw["status"] == "completed":
        pct = 100
    elif raw["status"] == "downloading":
        tot_b = int(raw.get("total_bytes") or 0)
        dl_b = int(raw.get("downloaded_bytes") or 0)
        if tot_b > 0:
            pct = max(3, min(99, int(round(100.0 * dl_b / tot_b))))
    elif raw["status"] == "running":
        wt = int(raw.get("windows_total") or 0)
        wc = int(raw.get("windows_completed") or 0)
        if wt > 0:
            pct = max(pct, 3, min(99, int(round(100.0 * wc / wt))))
        else:
            pct = max(pct, 3)

    return AiStatusResponse(
        status=raw["status"],
        triage_mode=raw.get("triage_mode", "smart"),
        model_id=model_id,
        model_installed=installed,
        downloaded_bytes=int(raw.get("downloaded_bytes") or 0),
        total_bytes=int(raw.get("total_bytes") or 0),
        download_speed_bps=raw.get("download_speed_bps"),
        windows_completed=int(raw.get("windows_completed") or 0),
        windows_total=int(raw.get("windows_total") or 0),
        findings_so_far=len(findings) if findings else int(raw.get("findings_so_far") or 0),
        percent=pct,
        eta_seconds=raw.get("eta_seconds"),
        current_stage=raw.get("current_stage"),
        error=raw.get("error"),
        available_models=models,
        summary=summary,
        findings=findings,
    )


# ── Local Semantic Embeddings (FastEmbed + SQLite BLOB + Offline Safe) ────────

def _get_fastembed_model() -> Any | None:
    """Return cached local bge-small-en ONNX TextEmbedding or None when offline."""
    global _embedder_instance, _embedder_failed_offline
    if _embedder_instance is not None:
        return _embedder_instance
    if _embedder_failed_offline:
        return None
    with _embed_lock:
        if _embedder_instance is not None:
            return _embedder_instance
        try:
            from fastembed import TextEmbedding

            cache_dir = get_models_dir() / "fastembed"
            cache_dir.mkdir(parents=True, exist_ok=True)
            try:
                _embedder_instance = TextEmbedding(
                    model_name=EMBED_MODEL_ID,
                    cache_dir=str(cache_dir),
                    local_files_only=True,
                )
            except Exception:
                _embedder_instance = TextEmbedding(
                    model_name=EMBED_MODEL_ID,
                    cache_dir=str(cache_dir),
                )
            return _embedder_instance
        except Exception as exc:
            logger.info("Semantic model unavailable offline; using lexical embeddings (%s)", exc)
            _embedder_failed_offline = True
            return None


def _offline_dense_embed(texts: list[str], dim: int = EMBED_DIM) -> np.ndarray:
    """Deterministic L2-normalized local hashing vector fallback when offline."""
    mat = np.zeros((len(texts), dim), dtype=np.float32)
    for idx, text in enumerate(texts):
        tokens = re.findall(r"[a-z0-9]{2,}", (text or "").lower())
        if not tokens:
            continue
        grams = list(tokens) + [f"{tokens[i]}_{tokens[i+1]}" for i in range(len(tokens) - 1)]
        for g in grams:
            h = hashlib.blake2b(g.encode("utf-8"), digest_size=8).digest()
            slot = int.from_bytes(h[:4], "little") % dim
            sign = 1.0 if (h[4] & 1) == 0 else -1.0
            mat[idx, slot] += sign
        norm = float(np.linalg.norm(mat[idx]))
        if norm > 0:
            mat[idx] /= norm
    return mat


def embed_texts(texts: list[str]) -> tuple[np.ndarray, str]:
    if not texts:
        return np.zeros((0, EMBED_DIM), dtype=np.float32), EMBED_MODEL_ID
    model = _get_fastembed_model()
    if model is not None:
        try:
            vecs = list(model.embed(texts, batch_size=32))
            arr = np.asarray(vecs, dtype=np.float32)
            norms = np.linalg.norm(arr, axis=1, keepdims=True)
            norms[norms == 0] = 1.0
            return (arr / norms).astype(np.float32), EMBED_MODEL_ID
        except Exception as exc:
            logger.warning("FastEmbed execution failed, using fallback embeddings: %s", exc)
    return _offline_dense_embed(texts, EMBED_DIM), "offline-lexical-384"


def _compose_message_embed_text(msg: dict[str, Any]) -> str:
    parts = [f"{msg.get('sender', '')}: {msg.get('body', '')}"]
    if msg.get("ocr_text"):
        parts.append(f"Document/Receipt Text: {str(msg['ocr_text'])[:700]}")
    voice = msg.get("transcript_en") or msg.get("transcript")
    if voice:
        parts.append(f"Voice Note: {str(voice)[:700]}")
    return "\n".join(parts).strip()


def _is_noise_message(msg: dict[str, Any]) -> bool:
    if msg["is_system"]:
        return True
    has_media_text = bool(
        (msg.get("ocr_text") or "").strip()
        or (msg.get("transcript_en") or "").strip()
        or (msg.get("transcript") or "").strip()
        or msg.get("attachment_name")
    )
    if has_media_text:
        return False
    words = [w for w in (msg.get("body") or "").split() if w.strip()]
    return len(words) <= 2


def embed_case_messages(
    case_id: str,
    conn: Any | None = None,
    cancel_event: threading.Event | None = None,
) -> int:
    """Compute and cache semantic vectors in SQLite message_embeddings for non-trivial messages."""
    def _run(c: Any) -> int:
        rows = c.execute(
            """
            SELECT id, sender, is_system, body, attachment_name, ocr_text, transcript, transcript_en
            FROM messages
            WHERE case_id = ?
            ORDER BY seq_num ASC, id ASC
            """,
            (case_id,),
        ).fetchall()
        msgs = [dict(r) for r in rows if not _is_noise_message(dict(r))]
        if not msgs:
            return 0

        existing_rows = c.execute(
            "SELECT message_id, model_id, text_hash FROM message_embeddings WHERE case_id = ?",
            (case_id,),
        ).fetchall()
        existing = {int(r["message_id"]): (r["model_id"], r["text_hash"]) for r in existing_rows}

        to_embed: list[tuple[int, str, str]] = []
        for m in msgs:
            txt = _compose_message_embed_text(m)
            t_hash = hashlib.sha256(txt.encode("utf-8")).hexdigest()[:24]
            prev = existing.get(m["id"])
            if prev and prev[1] == t_hash and prev[0] == EMBED_MODEL_ID:
                continue
            if prev and prev[1] == t_hash and _embedder_failed_offline and prev[0] == "offline-lexical-384":
                continue
            to_embed.append((m["id"], txt, t_hash))

        if not to_embed or (cancel_event is not None and cancel_event.is_set()):
            return len(msgs)

        vecs, used_model = embed_texts([t[1] for t in to_embed])
        now = utc_now_iso()
        c.executemany(
            """
            INSERT OR REPLACE INTO message_embeddings (
                message_id, case_id, model_id, text_hash, dim, vector_blob, updated_utc
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    mid,
                    case_id,
                    used_model,
                    t_hash,
                    int(vecs.shape[1]),
                    np.asarray(vecs[i], dtype=np.float32).tobytes(),
                    now,
                )
                for i, (mid, _txt, t_hash) in enumerate(to_embed)
            ],
        )
        return len(msgs)

    if conn is not None:
        return _run(conn)
    with db_session() as c:
        return _run(c)


def get_case_embedding_counts(case_id: str) -> tuple[int, int, str]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, is_system, body, attachment_name, ocr_text, transcript, transcript_en
            FROM messages WHERE case_id = ?
            """,
            (case_id,),
        ).fetchall()
        eligible = sum(1 for r in rows if not _is_noise_message(dict(r)))
        emb_rows = conn.execute(
            "SELECT model_id FROM message_embeddings WHERE case_id = ?", (case_id,)
        ).fetchall()
        model_id = "bge-small-en" if emb_rows else "bge-small-en"
        return len(emb_rows), eligible, model_id


# ── Local GGUF Downloader & Llama Loader ──────────────────────────────────────

def _download_gguf_resumable(
    case_id: str, model_id: str, cancel_ev: threading.Event
) -> Path:
    """Download Gemma GGUF weights with HTTP Range resume, transfer rate, ETA & cancel."""
    meta = AI_MODELS.get(model_id, AI_MODELS["gemma-3-4b-it"])
    models_dir = get_models_dir()
    final_path = models_dir / meta["filename"]
    if final_path.is_file() and final_path.stat().st_size > 1024 * 1024:
        return final_path

    part_path = models_dir / f"{meta['filename']}.part"
    existing_bytes = part_path.stat().st_size if part_path.is_file() else 0
    headers = {"Range": f"bytes={existing_bytes}-"} if existing_bytes > 0 else {}
    rate_tracker = ByteRateTracker(alpha=0.25)

    with httpx.Client(follow_redirects=True, timeout=30.0) as client:
        with client.stream("GET", meta["url"], headers=headers) as resp:
            if resp.status_code == 416:
                existing_bytes = 0
                part_path.unlink(missing_ok=True)
                return _download_gguf_resumable(case_id, model_id, cancel_ev)

            if resp.status_code not in (200, 206):
                raise RuntimeError(
                    f"Model download returned HTTP {resp.status_code}."
                )

            if resp.status_code == 200 and existing_bytes > 0:
                existing_bytes = 0

            content_len = int(resp.headers.get("content-length") or 0)
            total_bytes = existing_bytes + content_len if content_len > 0 else 0
            _set_ai_status(
                case_id,
                status="downloading",
                downloaded_bytes=existing_bytes,
                total_bytes=total_bytes,
                download_speed_bps=None,
                eta_seconds=None,
                current_stage=f"Downloading {meta['label'].split(' · ')[0]}…",
            )

            mode = "ab" if (resp.status_code == 206 and existing_bytes > 0) else "wb"
            downloaded = existing_bytes
            with part_path.open(mode) as fh:
                for chunk in resp.iter_bytes(chunk_size=1024 * 512):
                    if cancel_ev.is_set():
                        raise InterruptedError("Model download cancelled by user.")
                    fh.write(chunk)
                    downloaded += len(chunk)
                    speed_bps, eta_s = rate_tracker.update(downloaded, total_bytes or downloaded)
                    _set_ai_status(
                        case_id,
                        downloaded_bytes=downloaded,
                        total_bytes=total_bytes or downloaded,
                        download_speed_bps=speed_bps,
                        eta_seconds=eta_s,
                    )

    part_path.replace(final_path)
    return final_path


def get_local_llama(model_path: Path) -> Any:
    """Return cached Llama instance with RAM KV-cache enabled for fast static prefixes."""
    global _loaded_llm
    path_str = str(model_path.resolve())
    with _llm_lock:
        if _loaded_llm is not None and _loaded_llm[0] == path_str:
            return _loaded_llm[1]

        from llama_cpp import Llama
        from llama_cpp.llama_cache import LlamaRAMCache

        llm = Llama(
            model_path=path_str,
            n_ctx=4096,
            n_gpu_layers=-1,
            verbose=False,
        )
        llm.set_cache(LlamaRAMCache(capacity_bytes=256 * 1024 * 1024))
        _loaded_llm = (path_str, llm)
        return llm


def _call_chat_completion(
    model_path: Path,
    messages: list[dict[str, str]],
    expect_json: bool = True,
    max_tokens: int = 896,
) -> str:
    """Invoke bundled local llama-cpp-python Gemma runner."""
    llm = get_local_llama(model_path)
    kwargs: dict[str, Any] = {
        "messages": messages,
        "temperature": 0.1,
        "max_tokens": max_tokens,
    }
    if expect_json:
        kwargs["response_format"] = {"type": "json_object", "schema": FINDINGS_JSON_SCHEMA}
    resp = llm.create_chat_completion(**kwargs)
    return str(resp["choices"][0]["message"]["content"])


# ── Retrieval & Contiguous Same-Session Windows ───────────────────────────────

def _parse_utc_epoch(iso_str: str) -> float:
    try:
        return datetime.fromisoformat(iso_str.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def _extract_triage_keywords(
    objective: str,
    allegations: list[dict[str, str]],
    target_companies: list[str],
    docs_text: str,
) -> list[str]:
    corpus = " ".join(
        [
            objective,
            " ".join(a.get("text", "") for a in allegations),
            " ".join(target_companies),
            docs_text[:4000],
        ]
    )
    tokens = re.findall(r"[A-Za-z0-9]{4,}", corpus.lower())
    stopwords = {
        "with", "that", "this", "from", "into", "about", "were", "have", "been",
        "they", "their", "there", "which", "will", "would", "could", "should",
        "review", "case", "evidence", "under", "between", "messages", "whether",
    }
    keywords = list(dict.fromkeys(t for t in tokens if t not in stopwords))
    for k in FORENSIC_TRIAGE_KEYWORDS:
        if k not in keywords:
            keywords.append(k)
    return keywords[:60]


def _safe_bm25_query_ids(conn: Any, case_id: str, terms: list[str], limit: int = 50) -> list[int]:
    if not terms:
        return []
    clean_tokens = [re.sub(r"[^A-Za-z0-9_]", "", t) for t in terms]
    clean_tokens = [t for t in clean_tokens if len(t) >= 3][:24]
    if not clean_tokens:
        return []
    expr = " OR ".join(f'"{t}"*' for t in clean_tokens)
    try:
        rows = conn.execute(
            """
            SELECT message_id
            FROM messages_fts
            WHERE case_id = ? AND messages_fts MATCH ?
            ORDER BY bm25(messages_fts) ASC
            LIMIT ?
            """,
            (case_id, expr, limit),
        ).fetchall()
        return [int(r["message_id"]) for r in rows]
    except Exception:
        return []


def compute_hybrid_rrf_scores(
    conn: Any,
    case_id: str,
    queries: list[str],
    target_companies: list[str],
) -> dict[int, float]:
    """Compute Reciprocal Rank Fusion scores across lexical and semantic similarity."""
    rrf: dict[int, float] = {}

    emb_rows = conn.execute(
        "SELECT message_id, dim, vector_blob FROM message_embeddings WHERE case_id = ?",
        (case_id,),
    ).fetchall()
    emb_ids: list[int] = []
    emb_vecs: list[np.ndarray] = []
    expected_dim: int | None = None
    for er in emb_rows:
        dim = int(er["dim"])
        vec = np.frombuffer(er["vector_blob"], dtype=np.float32)
        if vec.size != dim or (expected_dim is not None and dim != expected_dim):
            continue
        expected_dim = dim
        emb_ids.append(int(er["message_id"]))
        emb_vecs.append(vec)

    emb_matrix = np.vstack(emb_vecs) if emb_vecs else None
    q_vecs, _ = embed_texts(queries) if (queries and emb_matrix is not None) else (None, EMBED_MODEL_ID)

    for q_idx, q_text in enumerate(queries):
        q_tokens = re.findall(r"[A-Za-z0-9]{3,}", q_text.lower()) + [
            t.lower() for t in target_companies
        ]
        bm25_ids = _safe_bm25_query_ids(conn, case_id, q_tokens + FORENSIC_TRIAGE_KEYWORDS[:10], limit=50)
        for rank, mid in enumerate(bm25_ids, start=1):
            rrf[mid] = rrf.get(mid, 0.0) + 1.0 / (60.0 + rank)

        if emb_matrix is not None and q_vecs is not None and q_idx < len(q_vecs):
            qv = q_vecs[q_idx]
            if qv.size == emb_matrix.shape[1]:
                sims = emb_matrix @ qv
                top_order = np.argsort(-sims)[:50]
                for rank, vec_idx in enumerate(top_order, start=1):
                    if sims[vec_idx] > 0.05:
                        mid = emb_ids[int(vec_idx)]
                        rrf[mid] = rrf.get(mid, 0.0) + 1.0 / (60.0 + rank)

    return rrf


def build_triage_windows(
    conn: Any,
    case_id: str,
    triage_mode: str,
    objective: str,
    allegations: list[dict[str, str]],
    target_companies: list[str],
    docs_text: str,
    window_max_msgs: int = SESSION_WINDOW_SIZE,
    max_window_chars: int = 5500,
) -> list[list[dict[str, Any]]]:
    """Build tight contiguous same-session windows (8-12 msgs, splitting >6h time gaps)."""
    rows = conn.execute(
        """
        SELECT m.*, es.label AS source_label
        FROM messages m
        INNER JOIN evidence_sources es ON es.id = m.evidence_source_id
        WHERE m.case_id = ?
        ORDER BY m.timestamp_utc ASC, es.ingested_utc ASC, m.seq_num ASC, m.id ASC
        """,
        (case_id,),
    ).fetchall()
    all_msgs = [dict(r) for r in rows]
    if not all_msgs:
        return []

    epochs = [_parse_utc_epoch(m["timestamp_utc"]) for m in all_msgs]

    def _split_same_session_chunks(indices: list[int], score_map: dict[int, float] | None = None) -> list[tuple[float, list[dict[str, Any]]]]:
        if not indices:
            return []
        out_chunks: list[tuple[float, list[dict[str, Any]]]] = []
        cur_indices: list[int] = []
        cur_chars = 0

        for idx in indices:
            m = all_msgs[idx]
            est_len = (
                len(m.get("body") or "")
                + len(m.get("ocr_text") or "")
                + len(m.get("transcript_en") or m.get("transcript") or "")
                + 130
            )
            if cur_indices:
                prev_idx = cur_indices[-1]
                prev_m = all_msgs[prev_idx]
                same_source = prev_m["evidence_source_id"] == m["evidence_source_id"]
                gap_s = abs(epochs[idx] - epochs[prev_idx]) if (epochs[idx] and epochs[prev_idx]) else 0.0
                if (
                    not same_source
                    or gap_s > MAX_SESSION_GAP_SECONDS
                    or len(cur_indices) >= window_max_msgs
                    or cur_chars + est_len > max_window_chars
                ):
                    win_msgs = [all_msgs[i] for i in cur_indices]
                    peak = max((score_map.get(all_msgs[i]["id"], 0.0) for i in cur_indices), default=0.0) if score_map else 0.0
                    out_chunks.append((peak, win_msgs))
                    cur_indices = []
                    cur_chars = 0

            cur_indices.append(idx)
            cur_chars += est_len

        if cur_indices:
            win_msgs = [all_msgs[i] for i in cur_indices]
            peak = max((score_map.get(all_msgs[i]["id"], 0.0) for i in cur_indices), default=0.0) if score_map else 0.0
            out_chunks.append((peak, win_msgs))
        return out_chunks

    if triage_mode == "exhaustive":
        valid_idxs = [i for i, m in enumerate(all_msgs) if not m["is_system"]]
        return [chunk for _score, chunk in _split_same_session_chunks(valid_idxs)]

    embed_case_messages(case_id, conn=conn)

    queries: list[str] = []
    if objective.strip():
        queries.append(objective.strip())
    for a in allegations:
        if (a.get("text") or "").strip():
            queries.append(f"{a['text']} {' '.join(target_companies)}".strip())
    if not queries:
        queries.append(" ".join([*target_companies, *FORENSIC_TRIAGE_KEYWORDS[:8]]))

    rrf_scores = compute_hybrid_rrf_scores(conn, case_id, queries, target_companies)
    keywords = _extract_triage_keywords(objective, allegations, target_companies, docs_text)
    broad_bm25 = set(_safe_bm25_query_ids(conn, case_id, keywords, limit=60))

    seed_scores: dict[int, float] = {}
    for idx, m in enumerate(all_msgs):
        if m["is_system"] or _is_noise_message(m):
            continue
        mid = m["id"]
        has_ocr_or_audio = bool(
            (m.get("ocr_text") or "").strip()
            or (m.get("transcript_en") or "").strip()
            or (m.get("transcript") or "").strip()
        )
        regex_hit = bool(FORENSIC_CUE_RE.search(m.get("body") or ""))
        base = rrf_scores.get(mid, 0.0)
        if has_ocr_or_audio:
            base += 0.035
        if regex_hit:
            base += 0.025
        if mid in broad_bm25:
            base += 0.015
        if base > 0:
            seed_scores[idx] = base

    if not seed_scores:
        valid_idxs = [i for i, m in enumerate(all_msgs) if not _is_noise_message(m)]
        chunks = _split_same_session_chunks(valid_idxs)
        return [c for _s, c in chunks[:MAX_FOCUSED_WINDOWS]]

    # Group contiguous per-source indices around top seeds within the same session (<=6h gaps)
    ranked_seeds = sorted(seed_scores.items(), key=lambda item: item[1], reverse=True)
    expanded_indices: set[int] = set()
    for seed_idx, _sc in ranked_seeds[:28]:
        src_id = all_msgs[seed_idx]["evidence_source_id"]
        seed_ep = epochs[seed_idx]
        for offset in range(-3, 4):
            nb = seed_idx + offset
            if not (0 <= nb < len(all_msgs)):
                continue
            if all_msgs[nb]["evidence_source_id"] != src_id or all_msgs[nb]["is_system"]:
                continue
            nb_ep = epochs[nb]
            if seed_ep and nb_ep and abs(nb_ep - seed_ep) > MAX_SESSION_GAP_SECONDS:
                continue
            expanded_indices.add(nb)

    sorted_indices = sorted(expanded_indices)
    id_score_map = {all_msgs[i]["id"]: s for i, s in seed_scores.items()}
    scored_chunks = _split_same_session_chunks(sorted_indices, score_map=id_score_map)

    # Keep top MAX_FOCUSED_WINDOWS by peak score, then restore chronological review order
    if len(scored_chunks) > MAX_FOCUSED_WINDOWS:
        scored_chunks = sorted(scored_chunks, key=lambda x: x[0], reverse=True)[:MAX_FOCUSED_WINDOWS]
        scored_chunks.sort(key=lambda x: (x[1][0]["timestamp_utc"], x[1][0]["id"]))

    return [chunk for _score, chunk in scored_chunks]


def _parse_findings_json(raw_text: str) -> list[dict[str, Any]]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.DOTALL)
        if not m:
            return []
        try:
            parsed = json.loads(m.group(0))
        except json.JSONDecodeError:
            return []

    items = parsed.get("findings") if isinstance(parsed, dict) else parsed
    return items if isinstance(items, list) else []


def _normalize_stance(raw: Any) -> str:
    val = str(raw or "Contextual").strip().lower()
    if val in {"supports", "support"}:
        return "Supports"
    if val in {"contradicts", "contradict"}:
        return "Contradicts"
    return "Contextual"


def _is_trivial_filler(msg: dict[str, Any]) -> bool:
    if (
        msg.get("attachment_name")
        or (msg.get("ocr_text") or "").strip()
        or (msg.get("transcript_en") or "").strip()
        or (msg.get("transcript") or "").strip()
    ):
        return False
    body = (msg.get("body") or "").strip()
    if not body:
        return True
    if FILLER_ACK_RE.match(body):
        return True
    return len(body.split()) <= 2


def _preserve_window_currency(text: str, window_has_rupee: bool, window_has_dollar: bool) -> str:
    if window_has_rupee and not window_has_dollar and "$" in text:
        return re.sub(r"\$(?=\s?\d)", "₹", text)
    return text


def _format_static_system_prompt(
    case_name: str,
    objective: str,
    target_companies: list[str],
    allegations: list[dict[str, str]],
    policy_brief: str,
    valid_tags: list[str],
) -> str:
    alleg_text = "\n".join(
        f"- {a.get('id', f'A{i+1}')}: {a.get('text', '')}"
        for i, a in enumerate(allegations)
        if a.get("text")
    ) or "- A1: General forensic relevance to case objective"

    companies_text = ", ".join(target_companies) if target_companies else "None specified"
    tags_text = ", ".join(valid_tags) if valid_tags else "Key, Privileged, Follow-Up"

    return (
        "You are Elnor, a rigorous digital forensics triage assistant.\n"
        "Analyze the chronological conversation session below and return ONLY valid JSON matching the schema.\n"
        "Strict Grounding Rules:\n"
        "1. Only cite exact integer message_id values present in this session window and copy the exact sender name.\n"
        "2. Evaluate the 3 messages before and after each target message to judge true intent (Supports, Contradicts, or Contextual).\n"
        "3. Preserve currency symbols verbatim (₹, INR, /-, $, €) — NEVER convert or replace ₹/INR with $.\n"
        "4. Never assign high relevance or substantive tags to short filler acknowledgements ('Okay', 'Let me check', 'Thank you'); cite the substantive message instead.\n"
        "5. Never fabricate contents of unreadable attachments (.dwg CAD, .zip, or .mp4 videos without transcripts); cite only extracted OCR/audio text or explicit captions.\n"
        "6. Only pick suggested_tag from Valid Coding Tags (or null).\n"
        "7. For every finding, write:\n"
        "   - rationale: crisp 1-sentence justification.\n"
        "   - suggested_note: 2-3 court-ready sentences summarizing conversational context, exact link to the allegation, and any caveat.\n\n"
        f"Case: {case_name}\n"
        f"Objective: {objective or 'Identify material communications, policy breaches, and financial misconduct.'}\n"
        f"Target Entities: {companies_text}\n"
        f"Allegations:\n{alleg_text}\n"
        f"Valid Coding Tags: {tags_text}\n"
        + (f"\nReference Policy & Brief:\n{policy_brief[:3000]}\n" if policy_brief.strip() else "")
    )


def _format_window_user_prompt(window: list[dict[str, Any]]) -> str:
    lines: list[str] = ["Review this contiguous chronological evidence window:"]
    for m in window:
        extras: list[str] = []
        att_name = (m.get("attachment_name") or "").strip()
        if att_name and Path(att_name).suffix.lower() in {".dwg", ".mp4", ".mov", ".zip", ".bin"} and not (m.get("ocr_text") or m.get("transcript")):
            extras.append(f"[Binary/Media attachment present: {att_name} — contents not extracted]")
        if m.get("transcript_en"):
            extras.append(f"[Voice EN]: {m['transcript_en']}")
        elif m.get("transcript"):
            extras.append(f"[Voice]: {m['transcript']}")
        if m.get("ocr_text"):
            ocr_snippet = " ".join(str(m["ocr_text"]).split())[:500]
            extras.append(f"[Extracted Text]: {ocr_snippet}")
        extra_str = " | " + " ".join(extras) if extras else ""
        lines.append(
            f"[message_id={m['id']} | MSG #{m['seq_num']} | {m['source_label']} | {m['timestamp_local'][:16]} | sender={m['sender']}]: "
            f"{(m.get('body') or '').strip()}{extra_str}"
        )
    return "\n".join(lines)


def run_ai_review_job(case_id: str, req_data: dict[str, Any]) -> None:
    """Run built-in Gemma AI review with contiguous session windows, guardrails & auto notes."""
    cancel_ev = _get_cancel_event(case_id)
    triage_mode = req_data.get("triage_mode", "smart")
    model_id = req_data.get("model_id", "gemma-3-4b-it")

    try:
        model_path = _download_gguf_resumable(case_id, model_id, cancel_ev)
        if cancel_ev.is_set():
            _set_ai_status(case_id, status="cancelled", current_stage="Cancelled.")
            return

        _set_ai_status(
            case_id,
            status="running",
            percent=3,
            download_speed_bps=None,
            current_stage="Selecting high-signal conversation windows…",
            eta_seconds=None,
        )

        with db_session() as conn:
            case_row = conn.execute("SELECT * FROM cases WHERE id = ?", (case_id,)).fetchone()
            if case_row is None:
                _set_ai_status(case_id, status="error", error="Case not found.")
                return

            try:
                companies = json.loads(case_row["target_companies_json"] or "[]")
            except json.JSONDecodeError:
                companies = []
            try:
                allegations = json.loads(case_row["allegations_json"] or "[]")
            except json.JSONDecodeError:
                allegations = []

            doc_rows = conn.execute(
                "SELECT filename, extracted_text FROM case_documents WHERE case_id = ? AND extracted_text != ''",
                (case_id,),
            ).fetchall()
            raw_docs = "\n\n".join(
                f"Document: {r['filename']}\n{r['extracted_text'][:4000]}"
                for r in doc_rows
            )

            schemas = list_case_coding_schemas(conn, case_id)
            valid_tag_map: dict[str, str] = {}
            for g in schemas:
                for t in g.tags:
                    valid_tag_map[t.label.strip().lower()] = t.label.strip()
            valid_tags = list(dict.fromkeys(valid_tag_map.values()))

            windows = build_triage_windows(
                conn=conn,
                case_id=case_id,
                triage_mode=triage_mode,
                objective=case_row["objective"] or case_row["background"] or "",
                allegations=allegations,
                target_companies=companies,
                docs_text=raw_docs,
            )

            conn.execute("DELETE FROM ai_findings WHERE case_id = ?", (case_id,))
            conn.execute("DELETE FROM ai_summaries WHERE case_id = ?", (case_id,))

        if not windows:
            _set_ai_status(
                case_id,
                status="completed",
                windows_completed=0,
                windows_total=0,
                findings_so_far=0,
                percent=100,
                eta_seconds=0,
                current_stage="No non-trivial messages matched review criteria.",
            )
            return

        policy_brief = ""
        if raw_docs.strip():
            _set_ai_status(case_id, current_stage="Digesting reference documents…")
            try:
                policy_brief = _call_chat_completion(
                    model_path=model_path,
                    messages=[
                        {
                            "role": "system",
                            "content": "Summarize key compliance thresholds, banned practices, and entities verbatim in under 600 tokens.",
                        },
                        {"role": "user", "content": raw_docs[:10000]},
                    ],
                    expect_json=False,
                    max_tokens=512,
                )
            except Exception:
                policy_brief = raw_docs[:2800]

        static_system_prompt = _format_static_system_prompt(
            case_name=case_row["name"],
            objective=case_row["objective"] or case_row["background"] or "",
            target_companies=companies,
            allegations=allegations,
            policy_brief=policy_brief,
            valid_tags=valid_tags,
        )

        windows_total = len(windows)
        eta_tracker = EtaTracker(alpha=0.25)
        _set_ai_status(
            case_id,
            status="running",
            windows_completed=0,
            windows_total=windows_total,
            findings_so_far=0,
            percent=3,
            current_stage=f"Analyzing window 1 of {windows_total}…",
        )

        total_verified = 0
        seen_message_ids: set[int] = set()
        verified_for_summary: list[dict[str, Any]] = []

        for w_idx, window in enumerate(windows):
            if cancel_ev.is_set():
                _set_ai_status(case_id, status="cancelled", current_stage="Cancelled by user.")
                return

            t_win = time.monotonic()
            _set_ai_status(
                case_id,
                current_stage=f"Analyzing window {w_idx + 1} of {windows_total} ({len(window)} msgs)…",
            )

            valid_by_id = {m["id"]: m for m in window}
            valid_by_seq: dict[int, list[dict[str, Any]]] = {}
            for m in window:
                valid_by_seq.setdefault(m["seq_num"], []).append(m)

            win_blob = " ".join(
                f"{m.get('body') or ''} {m.get('ocr_text') or ''} {m.get('transcript_en') or ''}"
                for m in window
            )
            win_has_rupee = ("₹" in win_blob) or ("INR" in win_blob.upper())
            win_has_dollar = "$" in win_blob

            raw_output = _call_chat_completion(
                model_path=model_path,
                messages=[
                    {"role": "system", "content": static_system_prompt},
                    {"role": "user", "content": _format_window_user_prompt(window)},
                ],
                expect_json=True,
                max_tokens=896,
            )

            parsed_items = _parse_findings_json(raw_output)
            now_utc = utc_now_iso()
            batch_rows: list[tuple[Any, ...]] = []

            for item in parsed_items:
                if not isinstance(item, dict):
                    continue
                raw_mid = item.get("message_id")
                try:
                    mid = int(raw_mid)
                except (TypeError, ValueError):
                    continue

                target_msg = valid_by_id.get(mid)
                if target_msg is None:
                    seq_candidates = valid_by_seq.get(mid, [])
                    if len(seq_candidates) == 1:
                        target_msg = seq_candidates[0]
                    else:
                        continue

                # Guardrail: validate exact sender attribution when model returns a sender
                claimed_sender = str(item.get("sender") or "").strip()
                if claimed_sender and claimed_sender.lower() != target_msg["sender"].strip().lower():
                    # Check if claimed sender matches another message in the window cleanly; otherwise reject misattribution
                    alt = next(
                        (
                            m
                            for m in window
                            if m["sender"].strip().lower() == claimed_sender.lower()
                            and not _is_trivial_filler(m)
                            and abs(m["seq_num"] - target_msg["seq_num"]) <= 2
                        ),
                        None,
                    )
                    if alt is not None:
                        target_msg = alt
                    else:
                        continue

                # Guardrail: skip trivial filler acknowledgements
                if _is_trivial_filler(target_msg):
                    continue

                if target_msg["id"] in seen_message_ids:
                    continue

                rel = str(item.get("relevance") or "medium").lower()
                if rel not in {"high", "medium", "low"}:
                    rel = "medium"

                stance = _normalize_stance(item.get("stance"))
                raw_tag = item.get("suggested_tag")
                resolved_tag = (
                    valid_tag_map.get(str(raw_tag).strip().lower()) if raw_tag else None
                )
                rationale = _preserve_window_currency(
                    str(item.get("rationale") or "").strip(),
                    win_has_rupee,
                    win_has_dollar,
                )
                if not rationale:
                    continue

                alleg_id = str(item.get("allegation_id") or "").strip()[:16] or "A1"
                suggested_note = _preserve_window_currency(
                    str(item.get("suggested_note") or "").strip(),
                    win_has_rupee,
                    win_has_dollar,
                )
                if not suggested_note:
                    suggested_note = (
                        f"{stance} {alleg_id} in {target_msg.get('source_label', 'chat')} "
                        f"(MSG #{target_msg['seq_num']} by {target_msg['sender']}): {rationale}"
                    )

                seen_message_ids.add(target_msg["id"])
                batch_rows.append(
                    (
                        case_id,
                        target_msg["id"],
                        target_msg["seq_num"],
                        target_msg.get("source_label") or "",
                        alleg_id,
                        stance,
                        rel,
                        resolved_tag,
                        rationale,
                        suggested_note,
                        "pending",
                        now_utc,
                    )
                )
                if rel in {"high", "medium"}:
                    verified_for_summary.append(
                        {
                            "seq": target_msg["seq_num"],
                            "source": target_msg.get("source_label") or "",
                            "sender": target_msg["sender"],
                            "allegation_id": alleg_id,
                            "stance": stance,
                            "relevance": rel,
                            "rationale": rationale,
                        }
                    )

            if batch_rows:
                with db_session() as conn:
                    conn.executemany(
                        """
                        INSERT INTO ai_findings (
                            case_id, message_id, message_seq, source_label,
                            allegation_id, stance, relevance, suggested_tag,
                            rationale, suggested_note, status, created_utc
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        batch_rows,
                    )
                total_verified += len(batch_rows)

            done_cnt = w_idx + 1
            eta_tracker.record_unit(time.monotonic() - t_win)
            eta = eta_tracker.eta_seconds(done_cnt, windows_total)
            pct = max(3, min(99, int(round(100.0 * done_cnt / max(1, windows_total)))))
            _set_ai_status(
                case_id,
                windows_completed=done_cnt,
                findings_so_far=total_verified,
                percent=pct,
                eta_seconds=eta,
            )

        if cancel_ev.is_set():
            _set_ai_status(case_id, status="cancelled", current_stage="Cancelled by user.")
            return

        _set_ai_status(
            case_id,
            current_stage="Synthesizing grounded Executive Summary…",
            eta_seconds=2,
        )
        if verified_for_summary:
            summary_input = "\n".join(
                f"- [MSG #{f['seq']} | {f['source']} | {f['sender']} | {f['allegation_id']} | {f['relevance'].upper()} | {f['stance']}]: {f['rationale']}"
                for f in verified_for_summary[:80]
            )
            alleg_header = "\n".join(
                f"{a.get('id', f'A{i+1}')}: {a.get('text', '')}"
                for i, a in enumerate(allegations)
                if a.get("text")
            )
            summary_text = _call_chat_completion(
                model_path=model_path,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "Write a concise, objective Executive Investigation Summary organized by Allegation (A1, A2, ...) "
                            "citing ONLY the verified [MSG #seq] findings provided and preserving currency symbols verbatim."
                        ),
                    },
                    {
                        "role": "user",
                        "content": (
                            (f"Allegations:\n{alleg_header}\n\n" if alleg_header else "")
                            + f"Verified Findings:\n{summary_input}"
                        ),
                    },
                ],
                expect_json=False,
                max_tokens=768,
            )
        else:
            summary_text = (
                "No high- or medium-relevance findings matched the configured allegations "
                "across the reviewed conversation sessions."
            )

        with db_session() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO ai_summaries (
                    case_id, model_id, summary_text, findings_count, generated_utc
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (case_id, model_id, summary_text.strip(), total_verified, utc_now_iso()),
            )

        _set_ai_status(
            case_id,
            status="completed",
            windows_completed=windows_total,
            findings_so_far=total_verified,
            percent=100,
            eta_seconds=0,
            current_stage="Completed",
            error=None,
        )
    except InterruptedError:
        _set_ai_status(case_id, status="cancelled", current_stage="Cancelled.")
    except Exception as exc:
        logger.warning("AI review error for case %s: %s", case_id, exc)
        _set_ai_status(
            case_id,
            status="error",
            current_stage=None,
            eta_seconds=None,
            error=str(exc),
        )


def enqueue_ai_review(
    case_id: str,
    background_tasks: BackgroundTasks,
    req_data: dict[str, Any],
) -> AiStatusResponse:
    curr = get_ai_status(case_id)
    if curr.status in {"downloading", "running"}:
        return curr

    cancel_ev = _get_cancel_event(case_id)
    cancel_ev.clear()

    model_id = req_data.get("model_id", "gemma-3-4b-it")
    models = _list_model_options()
    is_installed = any(m.id == model_id and m.installed for m in models)

    _set_ai_status(
        case_id,
        status="running" if is_installed else "downloading",
        triage_mode=req_data.get("triage_mode", "smart"),
        model_id=model_id,
        downloaded_bytes=0,
        total_bytes=0,
        download_speed_bps=None,
        windows_completed=0,
        windows_total=0,
        findings_so_far=0,
        percent=3,
        eta_seconds=None,
        current_stage="Preparing local Gemma review…" if is_installed else "Preparing Gemma model download…",
        error=None,
    )
    background_tasks.add_task(run_ai_review_job, case_id, req_data)
    return get_ai_status(case_id)


def accept_ai_finding(
    case_id: str, finding_id: int, custom_note: str | None = None
) -> AiFindingOut:
    """Apply an AI finding's suggested tag AND nuanced Reviewer Note cleanly."""
    with db_session() as conn:
        f_row = conn.execute(
            "SELECT * FROM ai_findings WHERE id = ? AND case_id = ?",
            (finding_id, case_id),
        ).fetchone()
        if f_row is None:
            raise KeyError(f"Finding {finding_id} not found.")

        msg_row = conn.execute(
            "SELECT * FROM messages WHERE id = ?", (f_row["message_id"],)
        ).fetchone()
        if msg_row is None:
            raise KeyError("Referenced message not found.")

        suggested_tag = f_row["suggested_tag"]
        next_tags_json = msg_row["tags_json"]
        if suggested_tag:
            schemas = list_case_coding_schemas(conn, case_id)
            try:
                curr_tags = json.loads(msg_row["tags_json"] or "[]")
                curr_tags = [str(t) for t in curr_tags] if isinstance(curr_tags, list) else []
            except json.JSONDecodeError:
                curr_tags = []
            next_tags = apply_tag_respecting_schema(curr_tags, suggested_tag, "add", schemas)
            next_tags_json = json.dumps(next_tags)

        # Auto-populate Reviewer Notes cleanly without clobbering existing notes
        base_note = (
            custom_note
            if custom_note is not None
            else (f_row["suggested_note"] if "suggested_note" in f_row.keys() else "")
        )
        clean_ai_note = (base_note or "").strip() or (f_row["rationale"] or "").strip()
        alleg_label = (f_row["allegation_id"] or "").strip() or "Review"
        formatted_entry = f"[AI Review · {alleg_label}]: {clean_ai_note}" if clean_ai_note else ""

        existing_notes = (msg_row["notes"] or "").strip()
        if formatted_entry:
            if formatted_entry in existing_notes:
                next_notes = existing_notes
            elif existing_notes:
                next_notes = f"{existing_notes}\n\n{formatted_entry}"
            else:
                next_notes = formatted_entry
        else:
            next_notes = existing_notes

        conn.execute(
            "UPDATE messages SET tags_json = ?, notes = ? WHERE id = ?",
            (next_tags_json, next_notes, msg_row["id"]),
        )
        sync_message_fts(conn, msg_row["id"])

        conn.execute(
            "UPDATE ai_findings SET status = 'accepted', suggested_note = ? WHERE id = ?",
            (clean_ai_note, finding_id),
        )
        log_audit_event(
            conn,
            case_id,
            action="AI_ACCEPTED",
            target_type="finding",
            target_id=str(finding_id),
            detail=f"Accepted AI finding on MSG #{f_row['message_seq']} (tag={suggested_tag or 'none'}, note applied).",
        )

    status = get_ai_status(case_id)
    for item in status.findings:
        if item.id == finding_id:
            return item
    raise KeyError("Updated finding missing.")


def dismiss_ai_finding(case_id: str, finding_id: int) -> AiFindingOut:
    with db_session() as conn:
        f_row = conn.execute(
            "SELECT * FROM ai_findings WHERE id = ? AND case_id = ?",
            (finding_id, case_id),
        ).fetchone()
        if f_row is None:
            raise KeyError(f"Finding {finding_id} not found.")
        conn.execute(
            "UPDATE ai_findings SET status = 'dismissed' WHERE id = ?", (finding_id,)
        )
        log_audit_event(
            conn,
            case_id,
            action="AI_DISMISSED",
            target_type="finding",
            target_id=str(finding_id),
            detail=f"Dismissed AI finding on MSG #{f_row['message_seq']}.",
        )
    status = get_ai_status(case_id)
    for item in status.findings:
        if item.id == finding_id:
            return item
    raise KeyError("Updated finding missing.")
