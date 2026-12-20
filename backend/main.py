"""FastAPI backend entrypoint, session token auth, and REST API routes for Elnor."""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import BackgroundTasks, Body, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response

from core.ai_review import (
    accept_ai_finding,
    cancel_ai_review,
    dismiss_ai_finding,
    enqueue_ai_review,
    get_ai_status,
)
from core.audio import enqueue_transcription, get_transcription_status
from core.coding import (
    apply_tag_respecting_schema,
    bulk_update_message_tags,
    list_case_coding_schemas,
    list_coding_templates,
    update_case_coding_schema,
)
from core.exporters import fetch_export_bundle
from core.exporters.excel_export import build_csv_bytes, build_excel_bytes
from core.exporters.pdf_exhibit import build_pdf_exhibit
from core.exporters.rsmf_builder import build_rsmf_package
from core.intake import (
    IntakeError,
    add_custodian_record,
    build_case_summary,
    create_case_record,
    delete_case_document_record,
    delete_case_record,
    delete_custodian_record,
    delete_source_record,
    guess_mime_type,
    ingest_source_into_case,
    list_case_custodians,
    list_case_sources,
    save_case_document,
    update_case_record,
)
from core.ocr import enqueue_ocr_job, get_ocr_status, process_case_document_ocr
from core.pipeline import (
    cancel_case_indexing,
    enqueue_case_media_pipeline,
    get_case_indexing_status,
)
from core.preview import (
    inspect_file_preview,
    render_pdf_page_png,
    resolve_contained_path,
)
from db import db_session, get_cases_dir, init_db, log_audit_event, sync_message_fts
from models import (
    AcceptFindingRequest,
    AiFindingOut,
    AiReviewStartRequest,
    AiStatusResponse,
    AllegationItem,
    AuditLogRecord,
    BulkTagRequest,
    BulkTagResponse,
    CaseCreate,
    CaseDocumentOut,
    CaseSettingsUpdate,
    CaseSummary,
    CaseUpdate,
    CodingGroupSchema,
    CodingSchemaUpdate,
    CodingTemplateOut,
    CustodianCreate,
    CustodianOut,
    EvidenceSourceOut,
    ExcelExportRequest,
    ExceptionRecord,
    FileRecord,
    IndexingStatusResponse,
    ManifestResponse,
    MessageOut,
    MessagePatch,
    MessagesResponse,
    OcrStartRequest,
    OcrStatusResponse,
    PdfExportRequest,
    PreviewInfoResponse,
    ReindexRequest,
    RsmfExportRequest,
    TranscribeRequest,
    TranscribeStatusResponse,
    UploadSourcesResponse,
)
from sample_data.generate_demo import (
    build_demo_policy_docx_bytes,
    build_demo_telegram_zip_bytes,
    build_demo_whatsapp_zip_bytes,
)

logger = logging.getLogger(__name__)
_BOOT_EPHEMERAL_TOKEN = secrets.token_hex(32)


def _resolve_required_token() -> str | None:
    """Return required session token, allowing unauthenticated requests only when ELNOR_DEV_MODE=1 and no token set."""
    configured = (os.environ.get("ELNOR_API_TOKEN") or "").strip()
    if configured:
        return configured
    if os.environ.get("ELNOR_DEV_MODE") == "1":
        return None
    return _BOOT_EPHEMERAL_TOKEN


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Elnor Forensic Messaging & eDiscovery API",
    version="1.0.0",
    docs_url="/docs" if os.environ.get("ELNOR_DEV_MODE") == "1" else None,
    redoc_url=None,
    lifespan=lifespan,
)


@app.exception_handler(Exception)
async def safe_unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error inside Elnor backend: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Check local Elnor engine logs for details."},
    )


@app.middleware("http")
async def elnor_session_auth_middleware(request: Request, call_next: Any) -> Any:
    if request.method == "OPTIONS" or request.url.path == "/api/health":
        return await call_next(request)

    expected = _resolve_required_token()
    if expected is not None:
        supplied = (request.headers.get("x-elnor-token") or "").strip()
        is_media_or_preview = request.method == "GET" and (
            request.url.path.startswith("/api/sources/")
            or request.url.path.startswith("/api/cases/")
        ) and (
            "/media/" in request.url.path
            or "/preview/" in request.url.path
            or request.url.path.endswith("/preview")
            or request.url.path.endswith("/download")
        )
        if not supplied and is_media_or_preview:
            supplied = (request.query_params.get("token") or "").strip()

        if not supplied or not hmac.compare_digest(supplied, expected):
            return JSONResponse(
                status_code=401,
                content={"detail": "Unauthorized: missing or invalid Elnor session token."},
            )

    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(https?://(localhost|127\.0\.0\.1):(5173|4173)|file://|null)$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Elnor-Token"],
    expose_headers=["Content-Disposition"],
)


def _row_to_message(row: sqlite3.Row) -> MessageOut:
    try:
        tags = json.loads(row["tags_json"] or "[]")
        if not isinstance(tags, list):
            tags = []
    except json.JSONDecodeError:
        tags = []

    keys = set(row.keys())
    return MessageOut(
        id=row["id"],
        case_id=row["case_id"],
        evidence_source_id=row["evidence_source_id"],
        source_label=row["source_label"] if "source_label" in keys else "",
        custodian_id=row["custodian_id"] if "custodian_id" in keys else None,
        custodian_name=row["custodian_name"] if "custodian_name" in keys else None,
        seq_num=row["seq_num"],
        external_id=row["external_id"],
        source_platform=row["source_platform"],
        sender=row["sender"],
        is_custodian=bool(row["is_custodian"]),
        is_system=bool(row["is_system"]),
        timestamp_raw=row["timestamp_raw"],
        timestamp_local=row["timestamp_local"],
        timestamp_utc=row["timestamp_utc"],
        body=row["body"],
        raw_line=row["raw_line"],
        attachment_name=row["attachment_name"],
        attachment_rel_path=row["attachment_rel_path"],
        attachment_mime=row["attachment_mime"],
        attachment_sha256=row["attachment_sha256"],
        attachment_size_bytes=row["attachment_size_bytes"] if "attachment_size_bytes" in keys else None,
        attachment_missing=bool(row["attachment_missing"]),
        reply_to_seq=row["reply_to_seq"],
        transcript=row["transcript"],
        detected_language=row["detected_language"] if "detected_language" in keys else None,
        transcript_en=row["transcript_en"] if "transcript_en" in keys else None,
        ocr_text=row["ocr_text"] if "ocr_text" in keys else None,
        tags=[str(t) for t in tags],
        notes=row["notes"] or "",
        has_exception=bool(row["has_exception"]) if "has_exception" in keys else False,
    )


def _build_fts_match_expression(query: str) -> str | None:
    """Sanitize raw search text into safe FTS5 MATCH prefix queries immune to -, \", ₹, :, /."""
    parts = re.findall(r"[0-9A-Za-z_\u00C0-\u024F\u0900-\u097F\u0600-\u06FF]+", query)
    if not parts:
        return None
    return " AND ".join(f'"{part}"*' for part in parts)


def _fetch_messages_query(
    conn: sqlite3.Connection,
    case_id: str,
    q: Optional[str] = None,
    source_id: Optional[str] = None,
    custodian_id: Optional[str] = None,
    sender: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    media_only: bool = False,
    tag: Optional[str] = None,
    has_exception: bool = False,
) -> MessagesResponse:
    case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
    if case_row is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")

    custodians = list_case_custodians(conn, case_id)
    sources = list_case_sources(conn, case_id)

    part_clauses = ["m.case_id = ?", "m.is_system = 0"]
    part_params: list[Any] = [case_id]
    if source_id and source_id.strip():
        part_clauses.append("m.evidence_source_id = ?")
        part_params.append(source_id.strip())
    part_rows = conn.execute(
        f"""
        SELECT m.sender
        FROM messages m
        WHERE {' AND '.join(part_clauses)}
        GROUP BY m.sender
        ORDER BY COUNT(*) DESC, m.sender ASC
        """,
        part_params,
    ).fetchall()
    participants = [r["sender"] for r in part_rows]

    clauses = ["m.case_id = ?"]
    params: list[Any] = [case_id]
    joins = [
        "INNER JOIN evidence_sources es ON es.id = m.evidence_source_id",
        "LEFT JOIN custodians c ON c.id = es.custodian_id",
        """
        LEFT JOIN files f
          ON f.evidence_source_id = m.evidence_source_id
         AND f.relative_path = m.attachment_rel_path
        """,
    ]

    if source_id and source_id.strip():
        clauses.append("m.evidence_source_id = ?")
        params.append(source_id.strip())

    if custodian_id and custodian_id.strip():
        clauses.append("es.custodian_id = ?")
        params.append(custodian_id.strip())

    if q and q.strip():
        fts_expr = _build_fts_match_expression(q.strip())
        if fts_expr:
            joins.append("INNER JOIN messages_fts fts ON fts.message_id = m.id")
            clauses.append("fts.case_id = ?")
            params.append(case_id)
            clauses.append("messages_fts MATCH ?")
            params.append(fts_expr)
        else:
            like_val = f"%{q.strip()}%"
            clauses.append(
                "(m.body LIKE ? OR m.sender LIKE ? OR COALESCE(m.attachment_name, '') LIKE ? "
                "OR COALESCE(m.transcript, '') LIKE ? OR COALESCE(m.transcript_en, '') LIKE ? "
                "OR COALESCE(m.ocr_text, '') LIKE ? OR COALESCE(m.notes, '') LIKE ?)"
            )
            params.extend([like_val] * 7)

    if sender and sender.strip():
        clauses.append("m.sender = ?")
        params.append(sender.strip())

    if date_from and date_from.strip():
        clauses.append("substr(m.timestamp_local, 1, 10) >= ?")
        params.append(date_from.strip()[:10])

    if date_to and date_to.strip():
        clauses.append("substr(m.timestamp_local, 1, 10) <= ?")
        params.append(date_to.strip()[:10])

    if media_only:
        clauses.append("(m.attachment_name IS NOT NULL OR m.attachment_missing = 1)")

    if tag and tag.strip():
        clauses.append(
            "EXISTS (SELECT 1 FROM json_each(m.tags_json) WHERE json_each.value = ?)"
        )
        params.append(tag.strip())

    if has_exception:
        clauses.append(
            "(m.attachment_missing = 1 OR EXISTS ("
            "SELECT 1 FROM exceptions ex "
            "WHERE ex.evidence_source_id = m.evidence_source_id AND ex.message_seq = m.seq_num))"
        )

    sql = f"""
        SELECT
            m.*,
            es.label AS source_label,
            es.custodian_id AS custodian_id,
            c.name AS custodian_name,
            f.size_bytes AS attachment_size_bytes,
            CASE WHEN m.attachment_missing = 1 OR EXISTS (
                SELECT 1 FROM exceptions ex
                WHERE ex.evidence_source_id = m.evidence_source_id AND ex.message_seq = m.seq_num
            ) THEN 1 ELSE 0 END AS has_exception
        FROM messages m
        {' '.join(joins)}
        WHERE {' AND '.join(clauses)}
        GROUP BY m.id
        ORDER BY m.timestamp_utc ASC, es.ingested_utc ASC, m.seq_num ASC, m.id ASC
    """
    rows = conn.execute(sql, params).fetchall()
    items = [_row_to_message(r) for r in rows]
    return MessagesResponse(
        messages=items,
        participants=participants,
        total=len(items),
        custodians=custodians,
        sources=sources,
    )


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "app": "Elnor", "version": "1.0.0"}


@app.get("/api/coding-templates", response_model=list[CodingTemplateOut])
def get_coding_templates() -> list[CodingTemplateOut]:
    return list_coding_templates()


@app.post("/api/cases", response_model=CaseSummary)
def create_case(payload: CaseCreate) -> CaseSummary:
    try:
        return create_case_record(payload)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.post("/api/cases/demo", response_model=CaseSummary)
def load_demo_case(background_tasks: BackgroundTasks) -> CaseSummary:
    try:
        case = create_case_record(
            CaseCreate(
                name="Project Meridian — Procurement Audit",
                matter_number="ELN-2026-0419",
                examiner="R. Deshmukh, CFE",
                objective=(
                    "Investigate whether procurement personnel bypassed CFO approval limits via split "
                    "invoices, backdated delivery challans, and off-ledger UPI facilitation fees."
                ),
                target_companies=["Apex Logistics Pvt. Ltd.", "Meridian Manufacturing Ltd."],
                allegations=[
                    AllegationItem(id="A1", text="Split invoicing below the ₹5,00,000 CFO approval threshold"),
                    AllegationItem(id="A2", text="Backdating delivery challan CH-2026-119 to November 2026"),
                    AllegationItem(id="A3", text="Off-ledger 12.5% UPI facilitation fee to personal account"),
                ],
                background=(
                    "Internal forensic review of Q4 Pune warehouse logistics procurement following "
                    "whistleblower alert regarding split invoicing below the ₹5,00,000 CFO approval "
                    "threshold, backdated delivery challans (CH-2026-119), and alleged off-ledger UPI "
                    "facilitation payments."
                ),
                timezone="Asia/Kolkata",
                coding_template="corporate_fraud",
                custodians=[
                    CustodianCreate(
                        name="Vikram Rao",
                        role="Procurement Head",
                        device_label="iPhone 15 Pro (Custodian A)",
                    ),
                    CustodianCreate(
                        name="Neha Kulkarni",
                        role="Vendor Coordinator",
                        device_label="Pixel 8 (Custodian B)",
                    ),
                ],
            )
        )
        cust_by_name = {c.name: c.id for c in case.custodians}

        ingest_source_into_case(
            case_id=case.id,
            zip_bytes=build_demo_whatsapp_zip_bytes(),
            original_filename="whatsapp_pune_freight_group.zip",
            custodian_id=cust_by_name.get("Neha Kulkarni"),
            label="WhatsApp — Pune Freight Group",
        )
        ingest_source_into_case(
            case_id=case.id,
            zip_bytes=build_demo_telegram_zip_bytes(),
            original_filename="telegram_vikram_arjun_direct.zip",
            custodian_id=cust_by_name.get("Vikram Rao"),
            label="Telegram — Vendor Direct",
        )
        save_case_document(
            case_id=case.id,
            file_bytes=build_demo_policy_docx_bytes(),
            original_filename="Procurement_Audit_SOP.docx",
        )

        enqueue_case_media_pipeline(case.id, background_tasks, prefer_cached_on_auto=True)

        with db_session() as conn:
            return build_case_summary(conn, case.id)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.get("/api/cases", response_model=list[CaseSummary])
def list_cases() -> list[CaseSummary]:
    init_db()
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id FROM cases ORDER BY created_utc DESC, rowid DESC"
        ).fetchall()
        return [build_case_summary(conn, r["id"]) for r in rows]


@app.get("/api/cases/{case_id}", response_model=CaseSummary)
def get_case(case_id: str) -> CaseSummary:
    with db_session() as conn:
        try:
            return build_case_summary(conn, case_id)
        except IntakeError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.patch("/api/cases/{case_id}", response_model=CaseSummary)
def patch_case(case_id: str, payload: CaseUpdate) -> CaseSummary:
    try:
        return update_case_record(case_id, payload)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.delete("/api/cases/{case_id}")
def delete_case(case_id: str) -> dict[str, Any]:
    try:
        delete_case_record(case_id)
        return {"deleted": True, "case_id": case_id}
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.patch("/api/cases/{case_id}/coding-schema", response_model=list[CodingGroupSchema])
def patch_coding_schema(case_id: str, payload: CodingSchemaUpdate) -> list[CodingGroupSchema]:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
        return update_case_coding_schema(conn, case_id, payload)


@app.get("/api/cases/{case_id}/audit-log", response_model=list[AuditLogRecord])
def get_case_audit_log(case_id: str) -> list[AuditLogRecord]:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
        rows = conn.execute(
            "SELECT * FROM audit_log WHERE case_id = ? ORDER BY id DESC",
            (case_id,),
        ).fetchall()
        return [AuditLogRecord(**dict(r)) for r in rows]


@app.post("/api/cases/{case_id}/custodians", response_model=CustodianOut)
def add_custodian(case_id: str, payload: CustodianCreate) -> CustodianOut:
    try:
        return add_custodian_record(case_id, payload)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.delete("/api/cases/{case_id}/custodians/{custodian_id}")
def delete_custodian(case_id: str, custodian_id: str) -> dict[str, Any]:
    try:
        delete_custodian_record(case_id, custodian_id)
        return {"deleted": True, "custodian_id": custodian_id}
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.post("/api/cases/{case_id}/documents", response_model=CaseDocumentOut)
async def upload_case_document(
    case_id: str,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
) -> CaseDocumentOut:
    content = await file.read()
    try:
        doc = save_case_document(case_id, content, file.filename or "reference_document")
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    background_tasks.add_task(process_case_document_ocr, case_id, doc.id, "auto", False)
    return doc


@app.delete("/api/cases/{case_id}/documents/{doc_id}", response_model=CaseSummary)
def delete_case_document(case_id: str, doc_id: str) -> CaseSummary:
    try:
        return delete_case_document_record(case_id, doc_id)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.post("/api/cases/{case_id}/sources/upload", response_model=UploadSourcesResponse)
async def upload_case_sources(
    case_id: str,
    background_tasks: BackgroundTasks,
    files: list[UploadFile] = File(...),
    custodian_id: Optional[str] = Form(None),
    label: Optional[str] = Form(None),
    custodian_ids_json: Optional[str] = Form(None),
    labels_json: Optional[str] = Form(None),
) -> UploadSourcesResponse:
    if not files:
        raise HTTPException(status_code=400, detail="At least one ZIP file is required.")

    per_file_custodians: list[Optional[str]] = []
    if custodian_ids_json:
        try:
            parsed_c = json.loads(custodian_ids_json)
            if isinstance(parsed_c, list):
                per_file_custodians = [str(x) if x else None for x in parsed_c]
        except json.JSONDecodeError:
            pass

    per_file_labels: list[Optional[str]] = []
    if labels_json:
        try:
            parsed_l = json.loads(labels_json)
            if isinstance(parsed_l, list):
                per_file_labels = [str(x) if x else None for x in parsed_l]
        except json.JSONDecodeError:
            pass

    ingested: list[EvidenceSourceOut] = []
    try:
        for idx, upload in enumerate(files):
            content = await upload.read()
            cid = per_file_custodians[idx] if idx < len(per_file_custodians) else custodian_id
            lbl = per_file_labels[idx] if idx < len(per_file_labels) else label
            src = ingest_source_into_case(
                case_id=case_id,
                zip_bytes=content,
                original_filename=upload.filename or f"export_{idx + 1}.zip",
                custodian_id=cid,
                label=lbl,
            )
            ingested.append(src)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    enqueue_case_media_pipeline(case_id, background_tasks, prefer_cached_on_auto=True)

    with db_session() as conn:
        case_summary = build_case_summary(conn, case_id)
    return UploadSourcesResponse(case=case_summary, sources=ingested)


@app.delete("/api/cases/{case_id}/sources/{source_id}", response_model=CaseSummary)
def delete_case_source(case_id: str, source_id: str) -> CaseSummary:
    try:
        return delete_source_record(case_id, source_id)
    except IntakeError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@app.patch("/api/cases/{case_id}/settings", response_model=CaseSummary)
def update_case_settings(case_id: str, payload: CaseSettingsUpdate) -> CaseSummary:
    if payload.timezone is not None:
        try:
            update_case_record(case_id, CaseUpdate(timezone=payload.timezone))
        except IntakeError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")

        if payload.custodian_sender is not None:
            if payload.source_id:
                conn.execute(
                    """
                    UPDATE messages
                    SET is_custodian = CASE WHEN sender = ? AND is_system = 0 THEN 1 ELSE 0 END
                    WHERE case_id = ? AND evidence_source_id = ?
                    """,
                    (payload.custodian_sender, case_id, payload.source_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE messages
                    SET is_custodian = CASE WHEN sender = ? AND is_system = 0 THEN 1 ELSE 0 END
                    WHERE case_id = ?
                    """,
                    (payload.custodian_sender, case_id),
                )

        return build_case_summary(conn, case_id)


@app.get("/api/cases/{case_id}/messages", response_model=MessagesResponse)
def get_case_messages(
    case_id: str,
    q: Optional[str] = Query(None),
    source_id: Optional[str] = Query(None),
    custodian_id: Optional[str] = Query(None),
    sender: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    media_only: bool = Query(False),
    tag: Optional[str] = Query(None),
    has_exception: bool = Query(False),
) -> MessagesResponse:
    with db_session() as conn:
        return _fetch_messages_query(
            conn=conn,
            case_id=case_id,
            q=q,
            source_id=source_id,
            custodian_id=custodian_id,
            sender=sender,
            date_from=date_from,
            date_to=date_to,
            media_only=media_only,
            tag=tag,
            has_exception=has_exception,
        )


def _fetch_single_message_out(conn: sqlite3.Connection, message_id: int) -> MessageOut:
    updated = conn.execute(
        """
        SELECT
            m.*,
            es.label AS source_label,
            es.custodian_id AS custodian_id,
            c.name AS custodian_name,
            f.size_bytes AS attachment_size_bytes,
            CASE WHEN m.attachment_missing = 1 OR EXISTS (
                SELECT 1 FROM exceptions ex
                WHERE ex.evidence_source_id = m.evidence_source_id AND ex.message_seq = m.seq_num
            ) THEN 1 ELSE 0 END AS has_exception
        FROM messages m
        INNER JOIN evidence_sources es ON es.id = m.evidence_source_id
        LEFT JOIN custodians c ON c.id = es.custodian_id
        LEFT JOIN files f
          ON f.evidence_source_id = m.evidence_source_id
         AND f.relative_path = m.attachment_rel_path
        WHERE m.id = ?
        """,
        (message_id,),
    ).fetchone()
    return _row_to_message(updated)


@app.get("/api/cases/{case_id}/messages/{message_id}/context", response_model=list[MessageOut])
def get_message_context_window(
    case_id: str,
    message_id: int,
    window: int = Query(2, ge=1, le=10),
) -> list[MessageOut]:
    with db_session() as conn:
        anchor = conn.execute(
            "SELECT id, evidence_source_id, seq_num FROM messages WHERE id = ? AND case_id = ?",
            (message_id, case_id),
        ).fetchone()
        if anchor is None:
            raise HTTPException(status_code=404, detail="Referenced message not found.")
        lo = max(1, int(anchor["seq_num"]) - window)
        hi = int(anchor["seq_num"]) + window
        rows = conn.execute(
            """
            SELECT
                m.*,
                es.label AS source_label,
                es.custodian_id AS custodian_id,
                c.name AS custodian_name,
                f.size_bytes AS attachment_size_bytes,
                CASE WHEN m.attachment_missing = 1 OR EXISTS (
                    SELECT 1 FROM exceptions ex
                    WHERE ex.evidence_source_id = m.evidence_source_id AND ex.message_seq = m.seq_num
                ) THEN 1 ELSE 0 END AS has_exception
            FROM messages m
            INNER JOIN evidence_sources es ON es.id = m.evidence_source_id
            LEFT JOIN custodians c ON c.id = es.custodian_id
            LEFT JOIN files f
              ON f.evidence_source_id = m.evidence_source_id
             AND f.relative_path = m.attachment_rel_path
            WHERE m.evidence_source_id = ?
              AND m.seq_num BETWEEN ? AND ?
            ORDER BY m.seq_num ASC, m.id ASC
            """,
            (anchor["evidence_source_id"], lo, hi),
        ).fetchall()
        return [_row_to_message(r) for r in rows]


@app.patch("/api/messages/{message_id}", response_model=MessageOut)
def patch_message(message_id: int, payload: MessagePatch) -> MessageOut:
    with db_session() as conn:
        existing = conn.execute(
            "SELECT * FROM messages WHERE id = ?", (message_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail=f"Message {message_id} not found.")

        case_id = existing["case_id"]
        tags_json = existing["tags_json"]
        if payload.tags is not None:
            deduped = list(dict.fromkeys(str(t).strip() for t in payload.tags if str(t).strip()))
            # Respect single-select schema invariants if caller passed multiple from same group
            schemas = list_case_coding_schemas(conn, case_id)
            normalized: list[str] = []
            for t in deduped:
                normalized = apply_tag_respecting_schema(normalized, t, "add", schemas)
            tags_json = json.dumps(normalized)
            if tags_json != existing["tags_json"]:
                log_audit_event(
                    conn,
                    case_id,
                    action="TAG_UPDATED",
                    target_type="message",
                    target_id=str(message_id),
                    detail=f"MSG #{existing['seq_num']} tags set to {normalized}.",
                )

        notes = existing["notes"] if payload.notes is None else payload.notes
        if payload.notes is not None and payload.notes != existing["notes"]:
            log_audit_event(
                conn,
                case_id,
                action="NOTE_UPDATED",
                target_type="message",
                target_id=str(message_id),
                detail=f"MSG #{existing['seq_num']} reviewer notes updated ({len(payload.notes)} chars).",
            )

        conn.execute(
            "UPDATE messages SET tags_json = ?, notes = ? WHERE id = ?",
            (tags_json, notes, message_id),
        )
        sync_message_fts(conn, message_id)
        return _fetch_single_message_out(conn, message_id)


@app.post("/api/cases/{case_id}/messages/bulk-tag", response_model=BulkTagResponse)
def bulk_tag_messages(case_id: str, payload: BulkTagRequest) -> BulkTagResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
        updated_ids = bulk_update_message_tags(
            conn,
            case_id=case_id,
            message_ids=payload.message_ids,
            tag=payload.tag,
            mode=payload.mode,
        )
        out_msgs = [_fetch_single_message_out(conn, mid) for mid in updated_ids]
        return BulkTagResponse(updated_count=len(out_msgs), messages=out_msgs)


@app.get("/api/cases/{case_id}/manifest", response_model=ManifestResponse)
def get_case_manifest(case_id: str) -> ManifestResponse:
    with db_session() as conn:
        try:
            case_summary = build_case_summary(conn, case_id)
        except IntakeError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

        file_rows = conn.execute(
            """
            SELECT
                f.id, f.case_id, f.evidence_source_id, es.label AS source_label,
                f.relative_path, f.filename, f.mime_type, f.size_bytes, f.sha256, f.ingested_utc
            FROM files f
            INNER JOIN evidence_sources es ON es.id = f.evidence_source_id
            WHERE f.case_id = ?
            ORDER BY es.ingested_utc ASC, f.relative_path ASC
            """,
            (case_id,),
        ).fetchall()
        files = [FileRecord(**dict(r)) for r in file_rows]
        return ManifestResponse(case=case_summary, sources=case_summary.sources, files=files)


@app.get("/api/cases/{case_id}/exceptions", response_model=list[ExceptionRecord])
def get_case_exceptions(
    case_id: str,
    source_id: Optional[str] = Query(None),
) -> list[ExceptionRecord]:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")

        clauses = ["e.case_id = ?"]
        params: list[Any] = [case_id]
        if source_id and source_id.strip():
            clauses.append("e.evidence_source_id = ?")
            params.append(source_id.strip())

        rows = conn.execute(
            f"""
            SELECT
                e.id, e.case_id, e.evidence_source_id, es.label AS source_label,
                e.code, e.severity, e.message_seq, e.filename, e.detail, e.raw_line, e.logged_utc
            FROM exceptions e
            INNER JOIN evidence_sources es ON es.id = e.evidence_source_id
            WHERE {' AND '.join(clauses)}
            ORDER BY es.ingested_utc ASC, COALESCE(e.message_seq, 999999999) ASC, e.id ASC
            """,
            params,
        ).fetchall()
        return [ExceptionRecord(**dict(r)) for r in rows]


def _resolve_media_target(
    conn: sqlite3.Connection,
    case_id: Optional[str],
    source_id: Optional[str],
    filename: str,
) -> tuple[Path, str, str, int, str]:
    clean_req = (filename or "").replace("\\", "/").lstrip("/")
    if not clean_req or "\x00" in clean_req or ".." in clean_req.split("/"):
        raise HTTPException(status_code=400, detail="Invalid attachment path.")

    if source_id:
        src_row = conn.execute(
            "SELECT id, extracted_dir FROM evidence_sources WHERE id = ?", (source_id,)
        ).fetchone()
        if src_row is None:
            raise HTTPException(status_code=404, detail=f"Source '{source_id}' not found.")
        extracted_root = Path(src_row["extracted_dir"])
        file_row = conn.execute(
            """
            SELECT relative_path, mime_type, sha256, size_bytes
            FROM files
            WHERE evidence_source_id = ?
              AND (LOWER(relative_path) = LOWER(?) OR LOWER(filename) = LOWER(?))
            ORDER BY CASE WHEN LOWER(relative_path) = LOWER(?) THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (source_id, clean_req, Path(clean_req).name, clean_req),
        ).fetchone()
        rel_target = file_row["relative_path"] if file_row else clean_req
    else:
        assert case_id is not None
        file_row = conn.execute(
            """
            SELECT f.relative_path, f.mime_type, f.sha256, f.size_bytes, es.extracted_dir
            FROM files f
            INNER JOIN evidence_sources es ON es.id = f.evidence_source_id
            WHERE f.case_id = ?
              AND (LOWER(f.relative_path) = LOWER(?) OR LOWER(f.filename) = LOWER(?))
            ORDER BY CASE WHEN LOWER(f.relative_path) = LOWER(?) THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (case_id, clean_req, Path(clean_req).name, clean_req),
        ).fetchone()
        if file_row is None:
            raise HTTPException(status_code=404, detail=f"Attachment '{filename}' not found.")
        extracted_root = Path(file_row["extracted_dir"])
        rel_target = file_row["relative_path"]

    try:
        candidate = resolve_contained_path(extracted_root, rel_target)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    mime_type = (file_row["mime_type"] if file_row else None) or guess_mime_type(candidate)
    sha = (file_row["sha256"] if file_row else None) or ""
    sz = int(file_row["size_bytes"]) if (file_row and file_row["size_bytes"] is not None) else candidate.stat().st_size
    return candidate, mime_type, sha, sz, rel_target


def _serve_media_from_source(
    conn: sqlite3.Connection,
    case_id: Optional[str],
    source_id: Optional[str],
    filename: str,
) -> FileResponse:
    candidate, mime_type, _sha, _sz, _rel = _resolve_media_target(conn, case_id, source_id, filename)
    return FileResponse(
        path=candidate,
        media_type=mime_type,
        headers={"Content-Disposition": f'inline; filename="{candidate.name}"'},
    )


def _resolve_case_doc_target(conn: sqlite3.Connection, case_id: str, doc_id: str) -> tuple[Path, sqlite3.Row]:
    row = conn.execute(
        "SELECT * FROM case_documents WHERE id = ? AND case_id = ?",
        (doc_id, case_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Reference document not found.")
    docs_root = (get_cases_dir() / case_id / "documents").resolve()
    candidate = Path(row["file_path"]).resolve()
    if not candidate.is_relative_to(docs_root):
        raise HTTPException(status_code=403, detail="Access denied: document escapes case root.")
    if not candidate.is_file():
        raise HTTPException(status_code=404, detail="Document file missing on disk.")
    return candidate, row


@app.get("/api/sources/{source_id}/media/{filename:path}")
def stream_source_media(source_id: str, filename: str) -> FileResponse:
    with db_session() as conn:
        return _serve_media_from_source(conn, case_id=None, source_id=source_id, filename=filename)


@app.get("/api/sources/{source_id}/preview-info/{filename:path}", response_model=PreviewInfoResponse)
def preview_source_info(source_id: str, filename: str) -> PreviewInfoResponse:
    with db_session() as conn:
        candidate, mime_type, sha, sz, rel = _resolve_media_target(conn, None, source_id, filename)
        msg_row = conn.execute(
            """
            SELECT ocr_text FROM messages
            WHERE evidence_source_id = ?
              AND (LOWER(attachment_rel_path) = LOWER(?) OR LOWER(attachment_name) = LOWER(?))
              AND ocr_text IS NOT NULL
            LIMIT 1
            """,
            (source_id, rel, candidate.name),
        ).fetchone()
        extracted = msg_row["ocr_text"] if msg_row else ""
    try:
        return inspect_file_preview(
            candidate,
            filename=candidate.name,
            mime_type=mime_type,
            sha256=sha,
            size_bytes=sz,
            extracted_text=extracted or "",
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Preview failed: {exc}") from exc


@app.get("/api/sources/{source_id}/preview/{filename:path}")
def preview_source_page_or_file(
    source_id: str,
    filename: str,
    page: int = Query(1, ge=1, le=5000),
) -> Response:
    with db_session() as conn:
        candidate, mime_type, sha, _sz, _rel = _resolve_media_target(conn, None, source_id, filename)
    if candidate.suffix.lower() == ".pdf" or mime_type == "application/pdf":
        try:
            png_bytes = render_pdf_page_png(candidate, page_1idx=page, sha256=sha)
            return Response(
                content=png_bytes,
                media_type="image/png",
                headers={"Content-Disposition": f'inline; filename="{candidate.stem}_p{page}.png"'},
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"PDF page render failed: {exc}") from exc
    return FileResponse(
        path=candidate,
        media_type=mime_type,
        headers={"Content-Disposition": f'inline; filename="{candidate.name}"'},
    )


@app.get("/api/cases/{case_id}/documents/{doc_id}/preview-info", response_model=PreviewInfoResponse)
def preview_case_doc_info(case_id: str, doc_id: str) -> PreviewInfoResponse:
    with db_session() as conn:
        candidate, row = _resolve_case_doc_target(conn, case_id, doc_id)
    try:
        return inspect_file_preview(
            candidate,
            filename=row["filename"],
            mime_type=row["mime_type"],
            sha256=row["sha256"],
            size_bytes=row["size_bytes"],
            extracted_text=row["extracted_text"] or "",
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Document preview failed: {exc}") from exc


@app.get("/api/cases/{case_id}/documents/{doc_id}/preview")
def preview_case_doc_page_or_file(
    case_id: str,
    doc_id: str,
    page: int = Query(1, ge=1, le=5000),
) -> Response:
    with db_session() as conn:
        candidate, row = _resolve_case_doc_target(conn, case_id, doc_id)
    mime_type = row["mime_type"] or guess_mime_type(candidate)
    if candidate.suffix.lower() == ".pdf" or mime_type == "application/pdf":
        png_bytes = render_pdf_page_png(candidate, page_1idx=page, sha256=row["sha256"])
        return Response(
            content=png_bytes,
            media_type="image/png",
            headers={"Content-Disposition": f'inline; filename="{candidate.stem}_p{page}.png"'},
        )
    return FileResponse(
        path=candidate,
        media_type=mime_type,
        headers={"Content-Disposition": f'inline; filename="{row["filename"]}"'},
    )


@app.get("/api/cases/{case_id}/documents/{doc_id}/download")
def download_case_doc(case_id: str, doc_id: str) -> FileResponse:
    with db_session() as conn:
        candidate, row = _resolve_case_doc_target(conn, case_id, doc_id)
    return FileResponse(
        path=candidate,
        media_type=row["mime_type"] or guess_mime_type(candidate),
        headers={"Content-Disposition": f'attachment; filename="{row["filename"]}"'},
    )


@app.get("/api/cases/{case_id}/media/{filename:path}")
def stream_case_media(
    case_id: str,
    filename: str,
    source_id: Optional[str] = Query(None),
) -> FileResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
        return _serve_media_from_source(
            conn, case_id=case_id, source_id=source_id, filename=filename
        )


@app.get("/api/cases/{case_id}/indexing/status", response_model=IndexingStatusResponse)
def get_indexing_status(case_id: str) -> IndexingStatusResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
    return get_case_indexing_status(case_id)


@app.post("/api/cases/{case_id}/indexing/cancel", response_model=IndexingStatusResponse)
def cancel_indexing_job(case_id: str) -> IndexingStatusResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
    return cancel_case_indexing(case_id)


@app.post("/api/cases/{case_id}/indexing/reindex", response_model=IndexingStatusResponse)
def reindex_case_media(
    case_id: str,
    background_tasks: BackgroundTasks,
    payload: Optional[ReindexRequest] = Body(default=None),
) -> IndexingStatusResponse:
    req = payload or ReindexRequest()
    try:
        return enqueue_case_media_pipeline(
            case_id,
            background_tasks,
            run_ocr=req.run_ocr,
            run_audio=req.run_audio,
            run_embeddings=req.run_embeddings,
            lang_pack=req.lang_pack,
            deep_vision_ocr=req.deep_vision_ocr,
            whisper_model=req.whisper_model,
            translate_to_english=req.translate_to_english,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.") from exc


@app.post("/api/cases/{case_id}/ocr", response_model=OcrStatusResponse)
def start_case_ocr(
    case_id: str,
    background_tasks: BackgroundTasks,
    payload: Optional[OcrStartRequest] = Body(default=None),
) -> OcrStatusResponse:
    lang_pack = payload.lang_pack if payload else "auto"
    deep_vision = payload.deep_vision_ocr if payload else False
    try:
        st = enqueue_ocr_job(
            case_id, background_tasks, lang_pack=lang_pack, deep_vision_ocr=deep_vision
        )
        return OcrStatusResponse(**st)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.") from exc


@app.get("/api/cases/{case_id}/ocr/status", response_model=OcrStatusResponse)
def get_case_ocr_status(case_id: str) -> OcrStatusResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
    return OcrStatusResponse(**get_ocr_status(case_id))


@app.post("/api/cases/{case_id}/transcribe", response_model=TranscribeStatusResponse)
def transcribe_case_audio(
    case_id: str,
    background_tasks: BackgroundTasks,
    payload: Optional[TranscribeRequest] = Body(default=None),
) -> TranscribeStatusResponse:
    model_size = payload.model_size if payload else "medium"
    translate_to_english = payload.translate_to_english if payload else True
    try:
        return enqueue_transcription(
            case_id,
            background_tasks,
            model_size=model_size,
            translate_to_english=translate_to_english,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.") from exc


@app.get("/api/cases/{case_id}/transcribe/status", response_model=TranscribeStatusResponse)
def get_transcribe_status(case_id: str) -> TranscribeStatusResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
    return get_transcription_status(case_id)


@app.get("/api/cases/{case_id}/ai/status", response_model=AiStatusResponse)
def get_case_ai_status(case_id: str) -> AiStatusResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
    return get_ai_status(case_id)


@app.post("/api/cases/{case_id}/ai/start", response_model=AiStatusResponse)
def start_case_ai_review(
    case_id: str,
    background_tasks: BackgroundTasks,
    payload: AiReviewStartRequest,
) -> AiStatusResponse:
    with db_session() as conn:
        case_row = conn.execute("SELECT id FROM cases WHERE id = ?", (case_id,)).fetchone()
        if case_row is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found.")
    return enqueue_ai_review(case_id, background_tasks, payload.model_dump())


@app.post("/api/cases/{case_id}/ai/cancel", response_model=AiStatusResponse)
def cancel_case_ai_review(case_id: str) -> AiStatusResponse:
    return cancel_ai_review(case_id)


@app.post("/api/cases/{case_id}/ai/findings/{finding_id}/accept", response_model=AiFindingOut)
def accept_case_ai_finding(
    case_id: str,
    finding_id: int,
    payload: Optional[AcceptFindingRequest] = Body(default=None),
) -> AiFindingOut:
    try:
        return accept_ai_finding(
            case_id,
            finding_id,
            custom_note=payload.custom_note if payload else None,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/cases/{case_id}/ai/findings/{finding_id}/dismiss", response_model=AiFindingOut)
def dismiss_case_ai_finding(case_id: str, finding_id: int) -> AiFindingOut:
    try:
        return dismiss_ai_finding(case_id, finding_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _safe_download_stem(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._-")
    return cleaned[:64] or "elnor_exhibit"


@app.post("/api/cases/{case_id}/export/pdf")
def export_case_pdf(case_id: str, payload: PdfExportRequest) -> Response:
    with db_session() as conn:
        try:
            (
                case_summary,
                messages,
                files,
                exceptions,
                ai_findings,
                ai_summary,
                audit_logs,
            ) = fetch_export_bundle(
                conn,
                case_id,
                only_tagged=payload.only_tagged,
                context_window=payload.context_window,
                source_id=payload.source_id,
                message_ids=payload.message_ids,
            )
            log_audit_event(
                conn,
                case_id,
                action="EXPORT_CREATED",
                target_type="export",
                target_id="pdf",
                detail=f"Exported PDF exhibit ({len(messages)} msgs, context ±{payload.context_window}).",
            )
        except IntakeError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    pdf_bytes = build_pdf_exhibit(
        case=case_summary,
        messages=messages,
        files=files,
        exceptions=exceptions,
        bates_prefix=payload.bates_prefix,
        case_name_override=payload.case_name,
        matter_number_override=payload.matter_number,
        examiner_override=payload.examiner,
        include_notes=payload.include_notes,
        include_tags=payload.include_tags,
        include_ai_appendix=payload.include_ai_appendix,
        include_audit_log=payload.include_audit_log,
        ai_findings=ai_findings,
        ai_summary=ai_summary,
        audit_logs=audit_logs,
    )
    stem = _safe_download_stem(payload.case_name or case_summary.name)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{stem}_exhibit.pdf"'},
    )


@app.post("/api/cases/{case_id}/export/rsmf")
def export_case_rsmf(case_id: str, payload: RsmfExportRequest) -> Response:
    with db_session() as conn:
        try:
            case_summary, messages, _, _, _, _, _ = fetch_export_bundle(
                conn,
                case_id,
                only_tagged=payload.only_tagged,
                context_window=payload.context_window,
                source_id=payload.source_id,
                message_ids=payload.message_ids,
            )
            log_audit_event(
                conn,
                case_id,
                action="EXPORT_CREATED",
                target_type="export",
                target_id="rsmf",
                detail=f"Exported RSMF 2.0 package ({len(messages)} msgs).",
            )
        except IntakeError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    rsmf_bytes = build_rsmf_package(case=case_summary, messages=messages)
    stem = _safe_download_stem(case_summary.name)
    return Response(
        content=rsmf_bytes,
        media_type="message/rfc822",
        headers={"Content-Disposition": f'attachment; filename="{stem}.rsmf"'},
    )


@app.post("/api/cases/{case_id}/export/excel")
def export_case_excel(case_id: str, payload: ExcelExportRequest) -> Response:
    with db_session() as conn:
        try:
            (
                case_summary,
                messages,
                files,
                exceptions,
                ai_findings,
                _,
                audit_logs,
            ) = fetch_export_bundle(
                conn,
                case_id,
                only_tagged=payload.only_tagged,
                context_window=payload.context_window,
                source_id=payload.source_id,
                message_ids=payload.message_ids,
            )
            log_audit_event(
                conn,
                case_id,
                action="EXPORT_CREATED",
                target_type="export",
                target_id=payload.format,
                detail=f"Exported {payload.format.upper()} workbook ({len(messages)} msgs).",
            )
        except IntakeError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    stem = _safe_download_stem(case_summary.name)
    if payload.format == "csv":
        csv_bytes = build_csv_bytes(messages=messages, bates_prefix=payload.bates_prefix)
        return Response(
            content=csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{stem}_messages.csv"'},
        )

    xlsx_bytes = build_excel_bytes(
        case=case_summary,
        messages=messages,
        files=files,
        exceptions=exceptions,
        bates_prefix=payload.bates_prefix,
        include_ai_appendix=payload.include_ai_appendix,
        include_audit_log=payload.include_audit_log,
        ai_findings=ai_findings,
        audit_logs=audit_logs,
    )
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{stem}_forensic.xlsx"'},
    )
