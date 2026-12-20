"""Unified background media indexing pipeline for Elnor with ETA, % progress & cancel."""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

from fastapi import BackgroundTasks

import core.audio as audio_mod
from core.ai_review import embed_case_messages, get_case_embedding_counts
from core.ocr import get_ocr_status, is_ocr_candidate, run_case_ocr_job
from core.parsers import utc_now_iso
from core.progress import EtaTracker
from db import db_session
from models import IndexingStatusResponse, OcrStatusResponse, TranscribeStatusResponse

logger = logging.getLogger(__name__)

_pipe_lock = threading.Lock()
_PIPELINE_STATE: dict[str, dict[str, Any]] = {}
_CANCEL_EVENTS: dict[str, threading.Event] = {}


def _get_cancel_event(case_id: str) -> threading.Event:
    with _pipe_lock:
        ev = _CANCEL_EVENTS.get(case_id)
        if ev is None:
            ev = threading.Event()
            _CANCEL_EVENTS[case_id] = ev
        return ev


def cancel_case_indexing(case_id: str) -> IndexingStatusResponse:
    ev = _get_cancel_event(case_id)
    ev.set()
    with _pipe_lock:
        curr = _PIPELINE_STATE.get(case_id)
        if curr and curr.get("running"):
            curr["cancelled"] = True
            curr["active_stage"] = "cancelled"
            curr["stage_label"] = "Cancelling…"
    return get_case_indexing_status(case_id)


def _set_pipe_state(case_id: str, **fields: Any) -> dict[str, Any]:
    with _pipe_lock:
        curr = _PIPELINE_STATE.get(
            case_id,
            {
                "running": False,
                "cancelled": False,
                "active_stage": "idle",
                "stage_label": "Idle",
                "total_units": 0.0,
                "done_units": 0.0,
                "overall_percent": 0,
                "eta_seconds": None,
                "started_at": None,
                "started_mono": None,
                "tracker": None,
                "notice": None,
            },
        )
        curr.update(fields)
        _PIPELINE_STATE[case_id] = curr
        return dict(curr)


def get_case_indexing_status(case_id: str) -> IndexingStatusResponse:
    ocr = OcrStatusResponse(**get_ocr_status(case_id))
    audio = audio_mod.get_transcription_status(case_id)
    emb_indexed, emb_total, emb_model = get_case_embedding_counts(case_id)
    with _pipe_lock:
        pipe = dict(_PIPELINE_STATE.get(case_id, {}))

    running = bool(pipe.get("running"))
    cancelled = bool(pipe.get("cancelled")) or ocr.status == "cancelled" or audio.status == "cancelled"

    if cancelled and not running:
        overall = "cancelled"
    elif running or ocr.status == "running" or audio.status in {"running", "downloading_model"}:
        overall = "indexing"
    elif ocr.status == "error" or audio.status == "error":
        overall = "warning"
    elif ocr.status == "completed" or audio.status == "completed" or emb_indexed > 0:
        overall = "completed"
    else:
        overall = "idle"

    active_stage = str(pipe.get("active_stage") or overall)
    stage_label = str(pipe.get("stage_label") or "Idle")

    total_units = float(pipe.get("total_units") or 0.0)
    done_units = float(pipe.get("done_units") or 0.0)
    prev_pct = int(pipe.get("overall_percent") or 0)
    tracker: EtaTracker | None = pipe.get("tracker")

    if overall == "completed":
        pct = 100
        eta_sec = 0
        stage_label = "Completed"
        active_stage = "completed"
    elif overall == "cancelled":
        pct = prev_pct
        eta_sec = None
        stage_label = "Cancelled"
        active_stage = "cancelled"
    elif overall == "indexing":
        raw_pct = int(round(100.0 * done_units / total_units)) if total_units > 0 else 3
        pct = max(3, prev_pct, min(99, raw_pct))
        eta_sec = tracker.eta_seconds(int(round(done_units * 10)), int(round(total_units * 10))) if tracker else None
    else:
        pct = 0
        eta_sec = None

    started_mono = pipe.get("started_mono")
    elapsed = (
        round(max(0.0, time.monotonic() - started_mono), 1)
        if started_mono and overall == "indexing"
        else float(pipe.get("elapsed_seconds") or 0.0)
    )
    notice = pipe.get("notice") or ocr.error or audio.error

    return IndexingStatusResponse(
        case_id=case_id,
        overall_status=overall,
        overall_percent=pct,
        active_stage=active_stage,
        stage_label=stage_label,
        eta_seconds=eta_sec,
        started_at=pipe.get("started_at"),
        elapsed_seconds=elapsed,
        cancelled=cancelled,
        ocr=ocr,
        audio=audio,
        embeddings_indexed=emb_indexed,
        embeddings_total=emb_total,
        embedding_model=emb_model if emb_model else "bge-small-en",
        notice=notice,
    )


def run_case_media_pipeline(
    case_id: str,
    run_ocr: bool = True,
    run_audio: bool = True,
    run_embeddings: bool = True,
    lang_pack: str = "auto",
    deep_vision_ocr: bool = False,
    whisper_model: str = "medium",
    translate_to_english: bool = True,
) -> None:
    """Run OCR, voice transcription, and semantic index cleanly with ETA & cancellation."""
    clean_whisper = whisper_model if whisper_model in audio_mod.ALLOWED_MODELS else "medium"
    cancel_ev = _get_cancel_event(case_id)

    with _pipe_lock:
        pipe = _PIPELINE_STATE.get(case_id, {})
        tracker: EtaTracker = pipe.get("tracker") or EtaTracker(alpha=0.25)
        started_mono = pipe.get("started_mono") or time.monotonic()
        total_units = float(pipe.get("total_units") or 1.0)
        _PIPELINE_STATE[case_id] = {
            **pipe,
            "running": True,
            "cancelled": False,
            "tracker": tracker,
            "started_mono": started_mono,
            "done_units": 0.0,
            "total_units": total_units,
            "overall_percent": 3,
            "notice": None,
        }

    def _on_unit(unit_weight: float, unit_duration_s: float) -> None:
        with _pipe_lock:
            st = _PIPELINE_STATE.get(case_id)
            if not st:
                return
            st["done_units"] = float(st.get("done_units") or 0.0) + unit_weight
            tr: EtaTracker | None = st.get("tracker")
            if tr is not None:
                # Normalize duration onto 1.0-weight units for consistent cross-stage EMA
                norm_steps = max(1, int(round(unit_weight)))
                per_step = unit_duration_s / norm_steps
                for _ in range(norm_steps):
                    tr.record_unit(per_step)
            tot = max(1.0, float(st.get("total_units") or 1.0))
            next_pct = int(min(99, round(100.0 * st["done_units"] / tot)))
            st["overall_percent"] = max(int(st.get("overall_percent") or 3), 3, next_pct)

    try:
        if run_ocr and not cancel_ev.is_set():
            _set_pipe_state(
                case_id,
                active_stage="ocr",
                stage_label="Extracting text from images & PDFs",
            )
            run_case_ocr_job(
                case_id,
                lang_pack=lang_pack,
                deep_vision_ocr=deep_vision_ocr,
                cancel_event=cancel_ev,
                on_unit_done=_on_unit,
            )

        if run_audio and not cancel_ev.is_set():
            _set_pipe_state(
                case_id,
                active_stage="audio",
                stage_label="Transcribing voice notes",
            )
            audio_mod.run_transcription_job(
                case_id,
                model_size=clean_whisper,
                translate_to_english=translate_to_english,
                cancel_event=cancel_ev,
                on_unit_done=_on_unit,
            )

        if run_embeddings and not cancel_ev.is_set():
            _set_pipe_state(
                case_id,
                active_stage="embeddings",
                stage_label="Building semantic index",
            )
            t0 = time.monotonic()
            try:
                embed_case_messages(case_id)
                _on_unit(2.0, time.monotonic() - t0)
            except Exception as exc:
                logger.warning("Semantic index warning for case %s: %s", case_id, exc)

        elapsed_final = round(max(0.0, time.monotonic() - started_mono), 1)
        if cancel_ev.is_set():
            _set_pipe_state(
                case_id,
                cancelled=True,
                active_stage="cancelled",
                stage_label="Cancelled",
                elapsed_seconds=elapsed_final,
            )
        else:
            _set_pipe_state(
                case_id,
                cancelled=False,
                active_stage="completed",
                stage_label="Completed",
                overall_percent=100,
                elapsed_seconds=elapsed_final,
            )
    except Exception as exc:
        logger.warning("Media indexing pipeline error for case %s: %s", case_id, exc)
        _set_pipe_state(case_id, notice=str(exc), active_stage="warning")
    finally:
        _set_pipe_state(case_id, running=False)


def enqueue_case_media_pipeline(
    case_id: str,
    background_tasks: BackgroundTasks,
    run_ocr: bool = True,
    run_audio: bool = True,
    run_embeddings: bool = True,
    lang_pack: str = "auto",
    deep_vision_ocr: bool = False,
    whisper_model: str = "medium",
    translate_to_english: bool = True,
    prefer_cached_on_auto: bool = False,
) -> IndexingStatusResponse:
    """Schedule automatic background OCR, voice transcription, and semantic index."""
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

    ocr_total = sum(1 for r in rows if is_ocr_candidate(r["attachment_name"])) + int(doc_count)
    audio_total = sum(1 for r in rows if audio_mod.is_audio_filename(r["attachment_name"]))

    effective_ocr = run_ocr and ocr_total > 0
    effective_audio = run_audio and audio_total > 0
    chosen_whisper = whisper_model if whisper_model in audio_mod.ALLOWED_MODELS else "medium"
    if (
        effective_audio
        and prefer_cached_on_auto
        and not audio_mod.is_model_cached(chosen_whisper)
        and audio_mod.is_model_cached("base")
    ):
        chosen_whisper = "base"

    total_units = (
        (ocr_total * 1.0 if effective_ocr else 0.0)
        + (audio_total * 3.0 if effective_audio else 0.0)
        + (2.0 if run_embeddings else 0.0)
    )

    if effective_ocr or effective_audio or run_embeddings:
        cancel_ev = _get_cancel_event(case_id)
        with _pipe_lock:
            curr = _PIPELINE_STATE.get(case_id, {})
            if curr.get("running"):
                return get_case_indexing_status(case_id)
            cancel_ev.clear()
            initial_stage = "ocr" if effective_ocr else ("audio" if effective_audio else "embeddings")
            initial_label = (
                "Extracting text from images & PDFs"
                if effective_ocr
                else ("Transcribing voice notes" if effective_audio else "Building semantic index")
            )
            _PIPELINE_STATE[case_id] = {
                "running": True,
                "cancelled": False,
                "active_stage": initial_stage,
                "stage_label": initial_label,
                "total_units": max(1.0, total_units),
                "done_units": 0.0,
                "overall_percent": 3,
                "eta_seconds": None,
                "started_at": utc_now_iso(),
                "started_mono": time.monotonic(),
                "elapsed_seconds": 0.0,
                "tracker": EtaTracker(alpha=0.25),
                "notice": None,
            }

        if effective_ocr:
            from core.ocr import _set_ocr_status

            _set_ocr_status(
                case_id,
                status="running",
                lang_pack=lang_pack,
                deep_vision_ocr=deep_vision_ocr,
                completed=0,
                total=ocr_total,
                dedup_skipped=0,
                current_file="Queued for OCR…",
                error=None,
            )
        if effective_audio:
            audio_mod._set_status(
                case_id,
                status="running",
                model_size=chosen_whisper,
                translate_to_english=translate_to_english,
                completed=0,
                total=audio_total,
                current_file="Queued after OCR…",
                error=None,
            )

        background_tasks.add_task(
            run_case_media_pipeline,
            case_id,
            effective_ocr,
            effective_audio,
            run_embeddings,
            lang_pack,
            deep_vision_ocr,
            chosen_whisper,
            translate_to_english,
        )

    return get_case_indexing_status(case_id)
