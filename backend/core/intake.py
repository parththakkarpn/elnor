"""Forensic matter creation, hardened multi-custodian intake, reference docs, and queries."""

from __future__ import annotations

import hashlib
import json
import logging
import mimetypes
import os
import re
import shutil
import sqlite3
import stat
import uuid
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from core.coding import list_case_coding_schemas, seed_coding_schema
from core.parsers import utc_now_iso
from core.parsers.telegram import parse_telegram_chat
from core.parsers.whatsapp import parse_whatsapp_chat
from db import (
    db_session,
    delete_case_fts,
    delete_source_fts,
    get_cases_dir,
    init_db,
    log_audit_event,
    sync_source_fts,
)
from models import (
    AllegationItem,
    CaseCreate,
    CaseDocumentOut,
    CaseSummary,
    CaseUpdate,
    CustodianCreate,
    CustodianOut,
    EvidenceSourceOut,
)

logger = logging.getLogger(__name__)

EXTRA_MIME_TYPES = {
    ".opus": "audio/ogg",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".pdf": "application/pdf",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".md": "text/markdown",
    ".txt": "text/plain",
}


class IntakeError(Exception):
    """Domain error raised during archive validation or forensic intake."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(65536):
            digest.update(chunk)
    return digest.hexdigest()


def guess_mime_type(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in EXTRA_MIME_TYPES:
        return EXTRA_MIME_TYPES[ext]
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def _validate_timezone(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, KeyError, ValueError) as exc:
        raise IntakeError(400, f"Invalid timezone '{tz_name}'.") from exc


def _is_macos_clutter(member_name: str) -> bool:
    posix = PurePosixPath(member_name.replace("\\", "/"))
    if "__MACOSX" in posix.parts:
        return True
    name = posix.name
    return name == ".DS_Store" or name.startswith("._")


def _validate_safe_member(member_name: str, extracted_root: Path) -> Path:
    if not member_name or "\x00" in member_name:
        raise IntakeError(400, "Security error: archive contains an invalid empty or null path.")
    normalized = member_name.replace("\\", "/")
    posix = PurePosixPath(normalized)
    win = PureWindowsPath(member_name)
    if (
        normalized.startswith("/")
        or posix.is_absolute()
        or win.is_absolute()
        or bool(win.drive)
        or ".." in posix.parts
        or ".." in win.parts
    ):
        raise IntakeError(
            400,
            f"Security error: archive entry '{member_name}' attempts directory traversal.",
        )

    target = (extracted_root / Path(*posix.parts)).resolve()
    root_resolved = extracted_root.resolve()
    if not target.is_relative_to(root_resolved):
        raise IntakeError(
            400,
            f"Security error: archive entry '{member_name}' escapes extraction directory.",
        )
    return target


MAX_ZIP_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB
MAX_ZIP_RATIO = 100
ZIP_RATIO_MIN_BYTES = 1024 * 1024  # Only enforce compression ratio above 1 MB extracted


def _force_remove_readonly(func: Any, path: str, _exc_info: Any) -> None:
    try:
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
        func(path)
    except Exception:
        pass


def _force_rmtree(target: Path) -> None:
    if target.exists():
        shutil.rmtree(target, onerror=_force_remove_readonly)


def _safe_extract_zip(source_zip: Path, extracted_dir: Path) -> None:
    if not zipfile.is_zipfile(source_zip):
        raise IntakeError(400, "CORRUPT_ARCHIVE: Uploaded file is not a valid ZIP archive.")

    archive_disk_bytes = max(source_zip.stat().st_size, 1)
    try:
        with zipfile.ZipFile(source_zip, "r") as zf:
            infos = [
                info
                for info in zf.infolist()
                if not info.is_dir() and not _is_macos_clutter(info.filename)
            ]

            declared_uncompressed = sum(max(0, int(info.file_size)) for info in infos)
            declared_compressed = sum(max(0, int(info.compress_size)) for info in infos)
            denom = max(declared_compressed, archive_disk_bytes, 1)

            if declared_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                raise IntakeError(
                    400,
                    "Security error: archive exceeds maximum uncompressed size limit (2 GB).",
                )
            if (
                declared_uncompressed > ZIP_RATIO_MIN_BYTES
                and (declared_uncompressed / denom) > MAX_ZIP_RATIO
            ):
                raise IntakeError(
                    400,
                    "Security error: zip-bomb detected (compression ratio exceeds 100:1).",
                )

            actual_uncompressed = 0
            for info in infos:
                if ((info.external_attr >> 16) & 0o170000) == 0o120000:
                    raise IntakeError(
                        400,
                        f"Security error: archive contains unsupported symbolic link '{info.filename}'.",
                    )
                target = _validate_safe_member(info.filename, extracted_dir)
                target.parent.mkdir(parents=True, exist_ok=True)
                entry_compressed = max(int(info.compress_size), 1)
                entry_actual = 0

                with zf.open(info, "r") as src, target.open("wb") as dst:
                    while True:
                        chunk = src.read(65536)
                        if not chunk:
                            break
                        entry_actual += len(chunk)
                        actual_uncompressed += len(chunk)
                        if actual_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                            raise IntakeError(
                                400,
                                "Security error: archive stream exceeds maximum uncompressed limit (2 GB).",
                            )
                        if (
                            entry_actual > ZIP_RATIO_MIN_BYTES
                            and (entry_actual / entry_compressed) > MAX_ZIP_RATIO
                        ) or (
                            actual_uncompressed > ZIP_RATIO_MIN_BYTES
                            and (actual_uncompressed / denom) > MAX_ZIP_RATIO
                        ):
                            raise IntakeError(
                                400,
                                "Security error: zip-bomb stream rejected (ratio exceeds 100:1).",
                            )
                        dst.write(chunk)
    except zipfile.BadZipFile as exc:
        raise IntakeError(400, f"CORRUPT_ARCHIVE: Invalid or corrupt ZIP archive ({exc}).") from exc


def _detect_platform_and_entrypoint(extracted_dir: Path) -> tuple[str, Path]:
    json_candidates = sorted(
        (p for p in extracted_dir.rglob("result.json") if p.is_file()),
        key=lambda p: (len(p.relative_to(extracted_dir).parts), p.as_posix().lower()),
    )
    if json_candidates:
        return "telegram", json_candidates[0]

    txt_candidates = [
        p
        for p in extracted_dir.rglob("*.txt")
        if p.is_file() and not p.name.startswith(".")
    ]
    if txt_candidates:
        def _txt_rank(path: Path) -> tuple[int, int, str]:
            name_l = path.name.lower()
            is_standard = 0 if (name_l == "_chat.txt" or "whatsapp" in name_l) else 1
            depth = len(path.relative_to(extracted_dir).parts)
            return (is_standard, depth, path.as_posix().lower())

        txt_candidates.sort(key=_txt_rank)
        return "whatsapp", txt_candidates[0]

    logger.warning("UNSUPPORTED_FORMAT: No result.json or .txt chat file found in %s", extracted_dir)
    raise IntakeError(
        400,
        "UNSUPPORTED_FORMAT: Archive does not contain a WhatsApp (.txt) chat export or Telegram (result.json).",
    )


def _select_custodian_sender(
    messages: list[dict[str, Any]], custodian_name: str | None = None
) -> str | None:
    non_system_senders = [m["sender"] for m in messages if not m["is_system"]]
    if not non_system_senders:
        return None

    if custodian_name and custodian_name.strip():
        target = custodian_name.strip().lower()
        for sender in non_system_senders:
            if sender.strip().lower() == target:
                return sender
        target_first = target.split()[0]
        for sender in non_system_senders:
            s_lower = sender.strip().lower()
            if s_lower.startswith(target_first) or target in s_lower:
                return sender

    counts: Counter[str] = Counter()
    first_seen: dict[str, int] = {}
    for idx, msg in enumerate(messages):
        if msg["is_system"]:
            continue
        sender = msg["sender"]
        counts[sender] += 1
        first_seen.setdefault(sender, idx)
    return min(counts.keys(), key=lambda s: (-counts[s], first_seen[s]))


def _derive_source_label(label: str | None, source_filename: str, platform: str) -> str:
    if label and label.strip():
        return label.strip()
    stem = Path(source_filename).stem
    stem = re.sub(r"[_-]+", " ", stem).strip()
    if stem and stem.lower() not in {"chat", "export", "whatsapp", "telegram"}:
        return f"{platform.capitalize()} — {stem}"
    return f"{platform.capitalize()} Export ({source_filename})"


def list_case_custodians(conn: sqlite3.Connection, case_id: str) -> list[CustodianOut]:
    rows = conn.execute(
        """
        SELECT c.*, COUNT(es.id) AS source_count
        FROM custodians c
        LEFT JOIN evidence_sources es ON es.custodian_id = c.id
        WHERE c.case_id = ?
        GROUP BY c.id
        ORDER BY c.created_utc ASC, c.rowid ASC
        """,
        (case_id,),
    ).fetchall()
    return [CustodianOut(**dict(r)) for r in rows]


def list_case_sources(conn: sqlite3.Connection, case_id: str) -> list[EvidenceSourceOut]:
    rows = conn.execute(
        """
        SELECT es.*, c.name AS custodian_name
        FROM evidence_sources es
        LEFT JOIN custodians c ON c.id = es.custodian_id
        WHERE es.case_id = ?
        ORDER BY es.ingested_utc ASC, es.rowid ASC
        """,
        (case_id,),
    ).fetchall()
    return [
        EvidenceSourceOut(
            id=r["id"],
            case_id=r["case_id"],
            custodian_id=r["custodian_id"],
            custodian_name=r["custodian_name"],
            label=r["label"],
            source_platform=r["source_platform"],
            source_filename=r["source_filename"],
            source_sha256=r["source_sha256"],
            source_size_bytes=r["source_size_bytes"],
            ingested_utc=r["ingested_utc"],
            total_messages=r["total_messages"],
            total_files=r["total_files"],
            total_exceptions=r["total_exceptions"],
        )
        for r in rows
    ]


def list_case_documents(conn: sqlite3.Connection, case_id: str) -> list[CaseDocumentOut]:
    rows = conn.execute(
        """
        SELECT id, case_id, filename, mime_type, size_bytes, sha256,
               extracted_text, ocr_status, ocr_error, uploaded_utc
        FROM case_documents
        WHERE case_id = ?
        ORDER BY uploaded_utc DESC, rowid DESC
        """,
        (case_id,),
    ).fetchall()
    return [CaseDocumentOut(**dict(r)) for r in rows]


def build_case_summary(conn: sqlite3.Connection, case_id: str) -> CaseSummary:
    case_row = conn.execute("SELECT * FROM cases WHERE id = ?", (case_id,)).fetchone()
    if case_row is None:
        raise IntakeError(404, f"Case '{case_id}' not found.")

    custodians = list_case_custodians(conn, case_id)
    sources = list_case_sources(conn, case_id)
    documents = list_case_documents(conn, case_id)
    coding_groups = list_case_coding_schemas(conn, case_id)
    if not coding_groups:
        coding_groups = seed_coding_schema(conn, case_id, "minimal")

    stats_row = conn.execute(
        """
        SELECT
            COUNT(*) AS total_messages,
            MIN(timestamp_local) AS date_range_start,
            MAX(timestamp_local) AS date_range_end,
            SUM(CASE WHEN attachment_name IS NOT NULL OR attachment_missing = 1 THEN 1 ELSE 0 END) AS media_count,
            SUM(CASE WHEN LOWER(COALESCE(attachment_name, '')) LIKE '%.opus'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.ogg'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.m4a'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.mp3'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.wav'
                 THEN 1 ELSE 0 END) AS audio_count,
            SUM(CASE WHEN LOWER(COALESCE(attachment_name, '')) LIKE '%.png'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.jpg'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.jpeg'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.webp'
                      OR LOWER(COALESCE(attachment_name, '')) LIKE '%.pdf'
                 THEN 1 ELSE 0 END) AS ocr_count
        FROM messages
        WHERE case_id = ?
        """,
        (case_id,),
    ).fetchone()

    files_count = conn.execute(
        "SELECT COUNT(*) AS cnt FROM files WHERE case_id = ?", (case_id,)
    ).fetchone()["cnt"]
    exc_count = conn.execute(
        "SELECT COUNT(*) AS cnt FROM exceptions WHERE case_id = ?", (case_id,)
    ).fetchone()["cnt"]

    try:
        companies = json.loads(case_row["target_companies_json"] or "[]")
        if not isinstance(companies, list):
            companies = []
    except json.JSONDecodeError:
        companies = []

    try:
        raw_allegations = json.loads(case_row["allegations_json"] or "[]")
        allegations = [
            AllegationItem(**a)
            for a in raw_allegations
            if isinstance(a, dict) and a.get("id") and a.get("text")
        ]
    except json.JSONDecodeError:
        allegations = []

    return CaseSummary(
        id=case_row["id"],
        name=case_row["name"],
        matter_number=case_row["matter_number"] or "",
        examiner=case_row["examiner"] or "Forensic Examiner",
        background=case_row["background"] or "",
        objective=case_row["objective"] or "",
        target_companies=[str(c) for c in companies],
        allegations=allegations,
        timezone=case_row["timezone"],
        created_utc=case_row["created_utc"],
        total_messages=int(stats_row["total_messages"] or 0) if stats_row else 0,
        total_files=int(files_count or 0),
        total_exceptions=int(exc_count or 0),
        total_custodians=len(custodians),
        total_sources=len(sources),
        total_documents=len(documents),
        date_range_start=stats_row["date_range_start"] if stats_row else None,
        date_range_end=stats_row["date_range_end"] if stats_row else None,
        media_count=int(stats_row["media_count"] or 0) if stats_row else 0,
        audio_count=int(stats_row["audio_count"] or 0) if stats_row else 0,
        ocr_count=int(stats_row["ocr_count"] or 0) if stats_row else 0,
        custodians=custodians,
        sources=sources,
        coding_groups=coding_groups,
        documents=documents,
    )


def create_case_record(payload: CaseCreate) -> CaseSummary:
    clean_name = payload.name.strip()
    if not clean_name:
        raise IntakeError(400, "Case name is required.")
    _validate_timezone(payload.timezone)

    init_db()
    case_id = str(uuid.uuid4())
    now = utc_now_iso()
    clean_companies = [c.strip() for c in payload.target_companies if c.strip()]
    clean_allegations = [
        {"id": a.id.strip() or f"A{idx+1}", "text": a.text.strip()}
        for idx, a in enumerate(payload.allegations)
        if a.text.strip()
    ]

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO cases (
                id, name, matter_number, examiner, background, objective,
                target_companies_json, allegations_json, timezone, created_utc
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                case_id,
                clean_name,
                payload.matter_number.strip(),
                payload.examiner.strip() or "Forensic Examiner",
                payload.background.strip(),
                payload.objective.strip(),
                json.dumps(clean_companies),
                json.dumps(clean_allegations),
                payload.timezone,
                now,
            ),
        )

        for cust in payload.custodians:
            if not cust.name.strip():
                continue
            conn.execute(
                """
                INSERT INTO custodians (id, case_id, name, role, device_label, notes, created_utc)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    case_id,
                    cust.name.strip(),
                    cust.role.strip(),
                    cust.device_label.strip(),
                    cust.notes.strip(),
                    now,
                ),
            )

        seed_coding_schema(conn, case_id, payload.coding_template)
        return build_case_summary(conn, case_id)


def update_case_record(case_id: str, payload: CaseUpdate) -> CaseSummary:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM cases WHERE id = ?", (case_id,)).fetchone()
        if row is None:
            raise IntakeError(404, f"Case '{case_id}' not found.")

        next_name = payload.name.strip() if payload.name is not None and payload.name.strip() else row["name"]
        next_matter = payload.matter_number.strip() if payload.matter_number is not None else row["matter_number"]
        next_examiner = (
            payload.examiner.strip() or "Forensic Examiner"
            if payload.examiner is not None
            else row["examiner"]
        )
        next_background = payload.background if payload.background is not None else row["background"]
        next_objective = payload.objective if payload.objective is not None else row["objective"]
        next_companies_json = (
            json.dumps([c.strip() for c in payload.target_companies if c.strip()])
            if payload.target_companies is not None
            else row["target_companies_json"]
        )
        next_allegations_json = (
            json.dumps(
                [
                    {"id": a.id.strip() or f"A{idx+1}", "text": a.text.strip()}
                    for idx, a in enumerate(payload.allegations)
                    if a.text.strip()
                ]
            )
            if payload.allegations is not None
            else row["allegations_json"]
        )
        next_tz = row["timezone"]

        if payload.timezone is not None and payload.timezone != row["timezone"]:
            tz = _validate_timezone(payload.timezone)
            next_tz = payload.timezone
            msg_rows = conn.execute(
                "SELECT id, timestamp_utc FROM messages WHERE case_id = ?", (case_id,)
            ).fetchall()
            updates: list[tuple[str, int]] = []
            for m in msg_rows:
                utc_str = m["timestamp_utc"]
                try:
                    dt_utc = datetime.fromisoformat(utc_str.replace("Z", "+00:00"))
                    if dt_utc.tzinfo is None:
                        dt_utc = dt_utc.replace(tzinfo=timezone.utc)
                    new_local = dt_utc.astimezone(tz).isoformat()
                except ValueError:
                    new_local = utc_str
                updates.append((new_local, m["id"]))
            conn.executemany("UPDATE messages SET timestamp_local = ? WHERE id = ?", updates)

        conn.execute(
            """
            UPDATE cases
            SET name = ?, matter_number = ?, examiner = ?, background = ?,
                objective = ?, target_companies_json = ?, allegations_json = ?, timezone = ?
            WHERE id = ?
            """,
            (
                next_name,
                next_matter,
                next_examiner,
                next_background,
                next_objective,
                next_companies_json,
                next_allegations_json,
                next_tz,
                case_id,
            ),
        )
        return build_case_summary(conn, case_id)


def add_custodian_record(case_id: str, payload: CustodianCreate) -> CustodianOut:
    clean_name = payload.name.strip()
    if not clean_name:
        raise IntakeError(400, "Custodian name is required.")

    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise IntakeError(404, f"Case '{case_id}' not found.")

        custodian_id = str(uuid.uuid4())
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO custodians (id, case_id, name, role, device_label, notes, created_utc)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                custodian_id,
                case_id,
                clean_name,
                payload.role.strip(),
                payload.device_label.strip(),
                payload.notes.strip(),
                now,
            ),
        )
        return CustodianOut(
            id=custodian_id,
            case_id=case_id,
            name=clean_name,
            role=payload.role.strip(),
            device_label=payload.device_label.strip(),
            notes=payload.notes.strip(),
            created_utc=now,
            source_count=0,
        )


def delete_custodian_record(case_id: str, custodian_id: str) -> None:
    with db_session() as conn:
        row = conn.execute(
            "SELECT id FROM custodians WHERE id = ? AND case_id = ?",
            (custodian_id, case_id),
        ).fetchone()
        if row is None:
            raise IntakeError(404, f"Custodian '{custodian_id}' not found in case '{case_id}'.")
        conn.execute(
            "DELETE FROM custodians WHERE id = ? AND case_id = ?",
            (custodian_id, case_id),
        )


def save_case_document(
    case_id: str, file_bytes: bytes, original_filename: str
) -> CaseDocumentOut:
    """Save an uploaded Reference Case Document and log to audit_log."""
    if not file_bytes:
        raise IntakeError(400, "Uploaded document is empty.")
    safe_name = Path(original_filename or "reference_doc").name or "reference_doc"
    doc_id = str(uuid.uuid4())
    doc_dir = get_cases_dir() / case_id / "documents" / doc_id
    doc_dir.mkdir(parents=True, exist_ok=True)
    doc_path = doc_dir / safe_name
    doc_path.write_bytes(file_bytes)
    os.chmod(doc_path, 0o444)

    digest = sha256_file(doc_path)
    mime = guess_mime_type(doc_path)
    now = utc_now_iso()

    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            shutil.rmtree(doc_dir, ignore_errors=True)
            raise IntakeError(404, f"Case '{case_id}' not found.")

        conn.execute(
            """
            INSERT INTO case_documents (
                id, case_id, filename, mime_type, size_bytes, sha256,
                file_path, extracted_text, ocr_status, uploaded_utc
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '', 'pending', ?)
            """,
            (doc_id, case_id, safe_name, mime, len(file_bytes), digest, str(doc_path), now),
        )
        log_audit_event(
            conn,
            case_id,
            action="DOC_UPLOADED",
            target_type="document",
            target_id=doc_id,
            detail=f"Uploaded reference document '{safe_name}' (SHA-256: {digest[:16]}...).",
        )

    return CaseDocumentOut(
        id=doc_id,
        case_id=case_id,
        filename=safe_name,
        mime_type=mime,
        size_bytes=len(file_bytes),
        sha256=digest,
        extracted_text="",
        ocr_status="pending",
        ocr_error=None,
        uploaded_utc=now,
    )


def delete_case_document_record(case_id: str, doc_id: str) -> CaseSummary:
    with db_session() as conn:
        row = conn.execute(
            "SELECT id FROM case_documents WHERE id = ? AND case_id = ?",
            (doc_id, case_id),
        ).fetchone()
        if row is None:
            raise IntakeError(404, f"Document '{doc_id}' not found.")
        conn.execute(
            "DELETE FROM case_documents WHERE id = ? AND case_id = ?",
            (doc_id, case_id),
        )
        summary = build_case_summary(conn, case_id)

    doc_dir = get_cases_dir() / case_id / "documents" / doc_id
    _force_rmtree(doc_dir)
    return summary


def ingest_source_into_case(
    case_id: str,
    zip_bytes: bytes,
    original_filename: str,
    custodian_id: str | None = None,
    label: str | None = None,
) -> EvidenceSourceOut:
    if not zip_bytes:
        raise IntakeError(400, f"Uploaded ZIP archive '{original_filename}' is empty.")

    init_db()
    with db_session() as conn:
        case_row = conn.execute("SELECT id, timezone FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise IntakeError(404, f"Case '{case_id}' not found.")
        timezone_name = case_row["timezone"]

        custodian_name: str | None = None
        if custodian_id and custodian_id.strip():
            cust_row = conn.execute(
                "SELECT id, name FROM custodians WHERE id = ? AND case_id = ?",
                (custodian_id.strip(), case_id),
            ).fetchone()
            if cust_row is None:
                raise IntakeError(404, f"Custodian '{custodian_id}' not found in case.")
            custodian_id = cust_row["id"]
            custodian_name = cust_row["name"]
        else:
            custodian_id = None

    source_id = str(uuid.uuid4())
    safe_filename = Path(original_filename or "evidence.zip").name or "evidence.zip"
    source_root = get_cases_dir() / case_id / "sources" / source_id
    source_dir = source_root / "source"
    extracted_dir = source_root / "extracted"

    try:
        source_dir.mkdir(parents=True, exist_ok=True)
        extracted_dir.mkdir(parents=True, exist_ok=True)

        source_path = source_dir / safe_filename
        source_path.write_bytes(zip_bytes)
        os.chmod(source_path, 0o444)
        source_sha256 = sha256_file(source_path)
        source_size_bytes = source_path.stat().st_size
        ingested_utc = utc_now_iso()

        _safe_extract_zip(source_path, extracted_dir)

        extracted_files: list[dict[str, Any]] = []
        for path in sorted(extracted_dir.rglob("*"), key=lambda p: p.as_posix().lower()):
            if not path.is_file():
                continue
            rel_path = path.relative_to(extracted_dir).as_posix()
            extracted_files.append(
                {
                    "relative_path": rel_path,
                    "filename": path.name,
                    "mime_type": guess_mime_type(path),
                    "size_bytes": path.stat().st_size,
                    "sha256": sha256_file(path),
                    "ingested_utc": ingested_utc,
                }
            )

        platform, entrypoint = _detect_platform_and_entrypoint(extracted_dir)
        resolved_label = _derive_source_label(label, safe_filename, platform)

        if platform == "telegram":
            messages, exceptions = parse_telegram_chat(
                entrypoint, extracted_files, timezone_name, extracted_dir=extracted_dir
            )
        else:
            messages, exceptions = parse_whatsapp_chat(
                entrypoint, extracted_files, timezone_name
            )

        cust_sender = _select_custodian_sender(messages, custodian_name)
        if cust_sender:
            for msg in messages:
                if not msg["is_system"] and msg["sender"] == cust_sender:
                    msg["is_custodian"] = 1

        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO evidence_sources (
                    id, case_id, custodian_id, label, source_platform, source_filename,
                    source_sha256, source_size_bytes, extracted_dir, ingested_utc,
                    total_messages, total_files, total_exceptions
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    source_id,
                    case_id,
                    custodian_id,
                    resolved_label,
                    platform,
                    safe_filename,
                    source_sha256,
                    source_size_bytes,
                    str(extracted_dir),
                    ingested_utc,
                    len(messages),
                    len(extracted_files),
                    len(exceptions),
                ),
            )

            conn.executemany(
                """
                INSERT INTO files (
                    case_id, evidence_source_id, relative_path, filename, mime_type,
                    size_bytes, sha256, ingested_utc
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        case_id,
                        source_id,
                        f["relative_path"],
                        f["filename"],
                        f["mime_type"],
                        f["size_bytes"],
                        f["sha256"],
                        f["ingested_utc"],
                    )
                    for f in extracted_files
                ],
            )

            conn.executemany(
                """
                INSERT INTO messages (
                    case_id, evidence_source_id, seq_num, external_id, source_platform,
                    sender, is_custodian, is_system, timestamp_raw, timestamp_local,
                    timestamp_utc, body, raw_line, attachment_name, attachment_rel_path,
                    attachment_mime, attachment_sha256, attachment_missing, reply_to_seq
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        case_id,
                        source_id,
                        m["seq_num"],
                        m["external_id"],
                        m["source_platform"],
                        m["sender"],
                        m["is_custodian"],
                        m["is_system"],
                        m["timestamp_raw"],
                        m["timestamp_local"],
                        m["timestamp_utc"],
                        m["body"],
                        m["raw_line"],
                        m["attachment_name"],
                        m["attachment_rel_path"],
                        m["attachment_mime"],
                        m["attachment_sha256"],
                        m["attachment_missing"],
                        m["reply_to_seq"],
                    )
                    for m in messages
                ],
            )

            conn.executemany(
                """
                INSERT INTO exceptions (
                    case_id, evidence_source_id, code, severity, message_seq,
                    filename, detail, raw_line, logged_utc
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        case_id,
                        source_id,
                        e["code"],
                        e["severity"],
                        e["message_seq"],
                        e["filename"],
                        e["detail"],
                        e["raw_line"],
                        e["logged_utc"],
                    )
                    for e in exceptions
                ],
            )

            sync_source_fts(conn, source_id)

        return EvidenceSourceOut(
            id=source_id,
            case_id=case_id,
            custodian_id=custodian_id,
            custodian_name=custodian_name,
            label=resolved_label,
            source_platform=platform,
            source_filename=safe_filename,
            source_sha256=source_sha256,
            source_size_bytes=source_size_bytes,
            ingested_utc=ingested_utc,
            total_messages=len(messages),
            total_files=len(extracted_files),
            total_exceptions=len(exceptions),
        )
    except Exception:
        _force_rmtree(source_root)
        raise


def delete_source_record(case_id: str, source_id: str) -> CaseSummary:
    with db_session() as conn:
        row = conn.execute(
            "SELECT id FROM evidence_sources WHERE id = ? AND case_id = ?",
            (source_id, case_id),
        ).fetchone()
        if row is None:
            raise IntakeError(404, f"Source '{source_id}' not found in case '{case_id}'.")
        delete_source_fts(conn, source_id)
        conn.execute(
            "DELETE FROM evidence_sources WHERE id = ? AND case_id = ?",
            (source_id, case_id),
        )
        summary = build_case_summary(conn, case_id)

    source_root = get_cases_dir() / case_id / "sources" / source_id
    _force_rmtree(source_root)
    return summary


def delete_case_record(case_id: str) -> None:
    with db_session() as conn:
        row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if row is None:
            raise IntakeError(404, f"Case '{case_id}' not found.")
        delete_case_fts(conn, case_id)
        conn.execute("DELETE FROM cases WHERE id = ?", (case_id,))

    case_dir = get_cases_dir() / case_id
    _force_rmtree(case_dir)
