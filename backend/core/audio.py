"""Local multilingual faster-whisper voice-note transcription & translation manager."""

from __future__ import annotations

import logging
import threading
import time
from pathlib import Path
from typing import Any, Callable

from fastapi import BackgroundTasks

from core.parsers import utc_now_iso
from db import db_session, sync_message_fts
from models import TranscribeStatusResponse

logger = logging.getLogger(__name__)

AUDIO_EXTENSIONS = {".opus", ".ogg", ".m4a", ".mp3", ".wav"}
ALLOWED_MODELS = {"small", "medium", "large-v3", "base"}

_model_lock = threading.Lock()
_whisper_models: dict[str, Any] = {}

_status_lock = threading.Lock()
_TRANSCRIBE_STATUS: dict[str, dict[str, Any]] = {}


def is_model_cached(model_size: str = "medium") -> bool:
    """Return True without loading weights if the requested Whisper model is cached."""
    clean_size = model_size if model_size in ALLOWED_MODELS else "medium"
    if clean_size in _whisper_models:
        return True
    try:
        from faster_whisper.utils import download_model

        download_model(clean_size, local_files_only=True)
        return True
    except Exception:
        return False


def get_whisper_model(model_size: str = "medium") -> Any:
    """Lazily initialize and cache a local CPU int8 WhisperModel."""
    clean_size = model_size if model_size in ALLOWED_MODELS else "medium"
    if clean_size in _whisper_models:
        return _whisper_models[clean_size]
    with _model_lock:
        if clean_size not in _whisper_models:
            from faster_whisper import WhisperModel

            try:
                _whisper_models[clean_size] = WhisperModel(
                    clean_size, device="cpu", compute_type="int8", local_files_only=True
                )
            except Exception:
                _whisper_models[clean_size] = WhisperModel(
                    clean_size, device="cpu", compute_type="int8"
                )
    return _whisper_models[clean_size]


def is_audio_filename(filename: str | None) -> bool:
    if not filename:
        return False
    return Path(filename).suffix.lower() in AUDIO_EXTENSIONS


def get_transcription_status(case_id: str) -> TranscribeStatusResponse:
    with _status_lock:
        raw = _TRANSCRIBE_STATUS.get(case_id)
        if raw is None:
            return TranscribeStatusResponse(status="idle")
        return TranscribeStatusResponse(**raw)


def _set_status(case_id: str, **fields: Any) -> TranscribeStatusResponse:
    with _status_lock:
        current = _TRANSCRIBE_STATUS.get(
            case_id,
            {
                "status": "idle",
                "model_size": "medium",
                "translate_to_english": True,
                "completed": 0,
                "total": 0,
                "percent": 0,
                "current_file": None,
                "error": None,
            },
        )
        current.update(fields)
        total = int(current.get("total") or 0)
        comp = int(current.get("completed") or 0)
        if current.get("status") == "completed":
            current["percent"] = 100
        elif total > 0:
            base = 3 if current.get("status") in {"running", "downloading_model"} else 0
            current["percent"] = max(base, min(99, int(round(100.0 * comp / total))))
        else:
            current["percent"] = 0
        _TRANSCRIBE_STATUS[case_id] = current
        return TranscribeStatusResponse(**current)


def _record_audio_exception(
    case_id: str,
    evidence_source_id: str,
    message_seq: int | None,
    filename: str | None,
    detail: str,
    severity: str = "WARNING",
) -> None:
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO exceptions (
                case_id, evidence_source_id, code, severity, message_seq,
                filename, detail, raw_line, logged_utc
            ) VALUES (?, ?, 'AUDIO_ERROR', ?, ?, ?, ?, NULL, ?)
            """,
            (case_id, evidence_source_id, severity, message_seq, filename, detail, utc_now_iso()),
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


def _run_whisper_pass(
    model: Any, audio_path: Path, task: str = "transcribe", multilingual: bool = True
) -> tuple[str, str, bool]:
    """Run Whisper with vad_filter=True, retrying once with vad_filter=False if empty."""
    segments, info = model.transcribe(
        str(audio_path),
        beam_size=1,
        task=task,
        multilingual=multilingual,
        vad_filter=True,
    )
    text = " ".join(
        seg.text.strip() for seg in segments if getattr(seg, "text", "").strip()
    ).strip()
    lang = str(getattr(info, "language", None) or "en").lower()
    if text:
        return text, lang, True

    segments_retry, info_retry = model.transcribe(
        str(audio_path),
        beam_size=1,
        task=task,
        multilingual=multilingual,
        vad_filter=False,
    )
    retry_text = " ".join(
        seg.text.strip() for seg in segments_retry if getattr(seg, "text", "").strip()
    ).strip()
    lang_retry = str(getattr(info_retry, "language", None) or lang or "en").lower()
    return retry_text, lang_retry, False


def _transcribe_multilingual_audio(
    model: Any, audio_path: Path, translate_to_english: bool = True
) -> tuple[str, str, str | None]:
    """Transcribe original speech and translate non-English audio to English when requested."""
    transcript, detected_lang, used_vad = _run_whisper_pass(
        model, audio_path, task="transcribe", multilingual=True
    )
    if not transcript:
        return "[No intelligible speech detected]", detected_lang, None

    transcript_en: str | None = None
    if translate_to_english and detected_lang != "en":
        segments_en, _ = model.transcribe(
            str(audio_path),
            beam_size=1,
            task="translate",
            multilingual=True,
            vad_filter=used_vad,
        )
        en_text = " ".join(
            seg.text.strip() for seg in segments_en if getattr(seg, "text", "").strip()
        ).strip()
        if not en_text and used_vad:
            segments_en_retry, _ = model.transcribe(
                str(audio_path),
                beam_size=1,
                task="translate",
                multilingual=True,
                vad_filter=False,
            )
            en_text = " ".join(
                seg.text.strip()
                for seg in segments_en_retry
                if getattr(seg, "text", "").strip()
            ).strip()
        if en_text:
            transcript_en = en_text

    return transcript, detected_lang, transcript_en


def run_transcription_job(
    case_id: str,
    model_size: str = "medium",
    translate_to_english: bool = True,
    cancel_event: threading.Event | None = None,
    on_unit_done: Callable[[float, float], None] | None = None,
) -> None:
    """Execute sequential multilingual Whisper transcription across all audio messages."""
    clean_size = model_size if model_size in ALLOWED_MODELS else "medium"

    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            _set_status(
                case_id,
                status="error",
                model_size=clean_size,
                translate_to_english=translate_to_english,
                current_file=None,
                error="Case not found.",
            )
            return

        msg_rows = conn.execute(
            """
            SELECT m.id, m.evidence_source_id, m.seq_num, m.attachment_name,
                   m.attachment_rel_path, es.extracted_dir
            FROM messages m
            INNER JOIN evidence_sources es ON es.id = m.evidence_source_id
            WHERE m.case_id = ?
              AND m.attachment_missing = 0
              AND m.attachment_rel_path IS NOT NULL
            ORDER BY m.timestamp_utc ASC, m.seq_num ASC
            """,
            (case_id,),
        ).fetchall()

    audio_msgs = [dict(r) for r in msg_rows if is_audio_filename(r["attachment_name"])]
    total = len(audio_msgs)
    if total == 0:
        _set_status(
            case_id,
            status="completed",
            model_size=clean_size,
            translate_to_english=translate_to_english,
            completed=0,
            total=0,
            current_file=None,
            error=None,
        )
        return

    # Check if requested model is missing locally; handle offline fallback gracefully
    if clean_size not in _whisper_models and not is_model_cached(clean_size):
        _set_status(
            case_id,
            status="downloading_model",
            model_size=clean_size,
            translate_to_english=translate_to_english,
            completed=0,
            total=total,
            current_file=f"faster-whisper-{clean_size}",
            error=None,
        )

    if cancel_event is not None and cancel_event.is_set():
        _set_status(case_id, status="cancelled", current_file=None, error=None)
        return

    effective_size = clean_size
    fallback_note: str | None = None
    try:
        model = get_whisper_model(effective_size)
    except Exception as exc:
        if effective_size != "base" and is_model_cached("base"):
            try:
                model = get_whisper_model("base")
                effective_size = "base"
                fallback_note = (
                    f"Whisper '{clean_size}' model unavailable offline; used locally cached 'base' model."
                )
                logger.info("Whisper offline fallback to cached 'base' for case %s", case_id)
            except Exception:
                model = None  # fall through to error handler
        else:
            model = None

        if model is None:
            err_msg = (
                f"Local Whisper '{clean_size}' model could not be loaded ({type(exc).__name__}: {exc}). "
                "Check your network connection for the one-time download or choose a cached model."
            )
            logger.warning("AUDIO_ERROR loading Whisper '%s' for case %s: %s", clean_size, case_id, err_msg)
            _record_audio_exception(
                case_id=case_id,
                evidence_source_id=audio_msgs[0]["evidence_source_id"],
                message_seq=audio_msgs[0]["seq_num"],
                filename=audio_msgs[0]["attachment_name"],
                detail=err_msg,
                severity="WARNING",
            )
            _set_status(
                case_id,
                status="error",
                model_size=clean_size,
                translate_to_english=translate_to_english,
                completed=0,
                total=total,
                current_file=None,
                error=err_msg,
            )
            return

    _set_status(
        case_id,
        status="running",
        model_size=effective_size,
        translate_to_english=translate_to_english,
        completed=0,
        total=total,
        current_file=audio_msgs[0]["attachment_name"],
        error=fallback_note,
    )

    completed = 0
    errors_seen: list[str] = []
    for msg in audio_msgs:
        if cancel_event is not None and cancel_event.is_set():
            _set_status(case_id, status="cancelled", current_file=None, error=None)
            return
        t0 = time.monotonic()
        filename = msg["attachment_name"]
        _set_status(case_id, status="running", current_file=filename)
        try:
            extracted_root = Path(msg["extracted_dir"]).resolve()
            audio_path = (extracted_root / msg["attachment_rel_path"]).resolve()
            if not audio_path.is_relative_to(extracted_root) or not audio_path.is_file():
                raise FileNotFoundError(f"Audio file '{filename}' missing on disk.")
            if audio_path.stat().st_size == 0:
                raise ValueError(f"Audio file '{filename}' is zero bytes.")

            transcript, detected_lang, transcript_en = _transcribe_multilingual_audio(
                model, audio_path, translate_to_english=translate_to_english
            )
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE messages
                    SET transcript = ?, detected_language = ?, transcript_en = ?
                    WHERE id = ?
                    """,
                    (transcript, detected_lang, transcript_en, msg["id"]),
                )
                sync_message_fts(conn, msg["id"])
        except Exception as exc:
            err_detail = f"Audio transcription failed for '{filename}': {exc}"
            logger.warning("AUDIO_ERROR in case %s: %s", case_id, err_detail)
            errors_seen.append(err_detail)
            _record_audio_exception(
                case_id=case_id,
                evidence_source_id=msg["evidence_source_id"],
                message_seq=msg["seq_num"],
                filename=filename,
                detail=err_detail,
                severity="WARNING",
            )
        finally:
            completed += 1
            _set_status(case_id, completed=completed)
            if on_unit_done is not None:
                on_unit_done(3.0, time.monotonic() - t0)

    if errors_seen and completed == len(errors_seen):
        _set_status(
            case_id,
            status="error",
            model_size=clean_size,
            translate_to_english=translate_to_english,
            completed=completed,
            total=total,
            current_file=None,
            error=errors_seen[0],
        )
    else:
        _set_status(
            case_id,
            status="completed",
            model_size=effective_size,
            translate_to_english=translate_to_english,
            completed=completed,
            total=total,
            current_file=None,
            error=errors_seen[0] if errors_seen else fallback_note,
        )


def enqueue_transcription(
    case_id: str,
    background_tasks: BackgroundTasks,
    model_size: str = "medium",
    translate_to_english: bool = True,
) -> TranscribeStatusResponse:
    """Queue background multilingual Whisper transcription for a case."""
    clean_size = model_size if model_size in ALLOWED_MODELS else "medium"
    current = get_transcription_status(case_id)
    if current.status in {"running", "downloading_model"}:
        return current

    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise KeyError(f"Case '{case_id}' not found.")
        rows = conn.execute(
            """
            SELECT attachment_name
            FROM messages
            WHERE case_id = ? AND attachment_missing = 0 AND attachment_rel_path IS NOT NULL
            ORDER BY timestamp_utc ASC, seq_num ASC
            """,
            (case_id,),
        ).fetchall()

    audio_files = [r["attachment_name"] for r in rows if is_audio_filename(r["attachment_name"])]
    if not audio_files:
        return _set_status(
            case_id,
            status="completed",
            model_size=clean_size,
            translate_to_english=translate_to_english,
            completed=0,
            total=0,
            current_file=None,
            error=None,
        )

    initial_state = (
        "running"
        if (clean_size in _whisper_models or is_model_cached(clean_size))
        else "downloading_model"
    )
    status = _set_status(
        case_id,
        status=initial_state,
        model_size=clean_size,
        translate_to_english=translate_to_english,
        completed=0,
        total=len(audio_files),
        current_file=audio_files[0] if initial_state == "running" else f"faster-whisper-{clean_size}",
        error=None,
    )
    background_tasks.add_task(run_transcription_job, case_id, clean_size, translate_to_english)
    return status
