"""Multi-sheet Excel (.xlsx) and UTF-8 BOM CSV forensic exporters for Elnor."""

from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from models import CaseSummary

HEADER_FILL = PatternFill(start_color="18181B", end_color="18181B", fill_type="solid")
HEADER_FONT = Font(bold=True, color="FFFFFF", size=10)
CELL_ALIGN = Alignment(vertical="top", wrap_text=True)

MESSAGE_HEADERS = [
    "Seq",
    "Bates_Ref",
    "Context_Type",
    "Custodian",
    "Chat_Source",
    "Local_Timestamp",
    "UTC_Timestamp",
    "Sender",
    "Body",
    "OCR_Text",
    "Voice_Transcript",
    "Detected_Language",
    "English_Transcript",
    "Attachment_Name",
    "Attachment_SHA256",
    "Attachment_Missing",
    "Tags",
    "Reviewer_Notes",
]


def _format_local_12h(iso_str: str) -> str:
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        tz_s = dt.strftime("%z")
        tz_fmt = f"{tz_s[:3]}:{tz_s[3:]}" if len(tz_s) == 5 else ""
        base = dt.strftime("%b %d, %Y · %I:%M %p")
        return f"{base} ({tz_fmt})" if tz_fmt else base
    except ValueError:
        return iso_str


def _message_row_values(msg: dict[str, Any], bates_prefix: str, export_idx: int) -> list[Any]:
    return [
        msg["seq_num"],
        f"{bates_prefix}{export_idx:05d}",
        "Context" if msg.get("is_context_message") else "Primary",
        msg.get("custodian_name") or "Unassigned",
        msg.get("source_label") or "",
        _format_local_12h(msg["timestamp_local"]),
        msg["timestamp_utc"],
        msg["sender"],
        msg["body"],
        msg.get("ocr_text") or "",
        msg.get("transcript") or "",
        msg.get("detected_language") or "",
        msg.get("transcript_en") or "",
        msg.get("attachment_name") or "",
        msg.get("attachment_sha256") or "",
        "YES" if msg.get("attachment_missing") else "NO",
        ", ".join(msg.get("tags") or []),
        msg.get("notes") or "",
    ]


def _style_sheet(ws: Any) -> None:
    ws.freeze_panes = "A2"
    for cell in ws[1]:
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(vertical="center", horizontal="left")

    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = CELL_ALIGN

    for col_idx, col_cells in enumerate(ws.columns, start=1):
        max_len = 0
        for cell in col_cells:
            val_str = "" if cell.value is None else str(cell.value)
            longest_line = max((len(line) for line in val_str.splitlines()), default=0)
            if longest_line > max_len:
                max_len = longest_line
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max(max_len + 4, 12), 56)


def build_excel_bytes(
    case: CaseSummary,
    messages: list[dict[str, Any]],
    files: list[dict[str, Any]],
    exceptions: list[dict[str, Any]],
    bates_prefix: str = "ELN01-",
    include_ai_appendix: bool = False,
    include_audit_log: bool = False,
    ai_findings: list[dict[str, Any]] | None = None,
    audit_logs: list[dict[str, Any]] | None = None,
) -> bytes:
    """Build a formatted .xlsx workbook with Messages, Hash_Manifest, Exceptions, and optional appendices."""
    clean_bates = (bates_prefix or "ELN01-").strip()
    wb = Workbook()

    ws_msg = wb.active
    ws_msg.title = "Messages"
    ws_msg.append(MESSAGE_HEADERS)
    for idx, msg in enumerate(messages, start=1):
        ws_msg.append(_message_row_values(msg, clean_bates, idx))
    _style_sheet(ws_msg)

    ws_hash = wb.create_sheet("Hash_Manifest")
    ws_hash.append(["Chat_Source", "Filename", "Relative_Path", "Size_Bytes", "SHA256", "Ingested_UTC"])
    for src in case.sources:
        ws_hash.append(
            [
                src.label,
                src.source_filename,
                f"[SOURCE ARCHIVE]/{src.source_filename}",
                src.source_size_bytes,
                src.source_sha256,
                src.ingested_utc,
            ]
        )
    for d in case.documents:
        ws_hash.append(
            [
                "[REFERENCE DOC]",
                d.filename,
                d.filename,
                d.size_bytes,
                d.sha256,
                d.uploaded_utc,
            ]
        )
    for f in files:
        ws_hash.append(
            [
                f.get("source_label") or "",
                f["filename"],
                f["relative_path"],
                f["size_bytes"],
                f["sha256"],
                f["ingested_utc"],
            ]
        )
    _style_sheet(ws_hash)

    ws_exc = wb.create_sheet("Exceptions")
    ws_exc.append(["Chat_Source", "Code", "Severity", "Message_Seq", "Filename", "Detail", "Raw_Line"])
    for ex in exceptions:
        ws_exc.append(
            [
                ex.get("source_label") or "",
                ex["code"],
                ex["severity"],
                ex["message_seq"] if ex["message_seq"] is not None else "",
                ex.get("filename") or "",
                ex["detail"],
                ex.get("raw_line") or "",
            ]
        )
    _style_sheet(ws_exc)

    if include_ai_appendix and ai_findings is not None:
        ws_ai = wb.create_sheet("AI_Findings")
        ws_ai.append(
            ["Msg_Seq", "Source", "Sender", "Allegation", "Stance", "Relevance", "Suggested_Tag", "Status", "Rationale"]
        )
        for f in ai_findings:
            ws_ai.append(
                [
                    f["message_seq"],
                    f.get("source_label") or "",
                    f.get("sender") or "",
                    f.get("allegation_id") or "",
                    f.get("stance") or "context",
                    f.get("relevance") or "medium",
                    f.get("suggested_tag") or "",
                    f.get("status") or "pending",
                    f.get("rationale") or "",
                ]
            )
        _style_sheet(ws_ai)

    if include_audit_log and audit_logs is not None:
        ws_aud = wb.create_sheet("Audit_Log")
        ws_aud.append(["ID", "UTC_Timestamp", "Action", "Target_Type", "Target_ID", "Detail"])
        for a in audit_logs:
            ws_aud.append(
                [
                    a["id"],
                    a["timestamp_utc"],
                    a["action"],
                    a["target_type"],
                    a["target_id"],
                    a["detail"],
                ]
            )
        _style_sheet(ws_aud)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_csv_bytes(
    messages: list[dict[str, Any]],
    bates_prefix: str = "ELN01-",
) -> bytes:
    clean_bates = (bates_prefix or "ELN01-").strip()
    text_buf = io.StringIO()
    writer = csv.writer(text_buf)
    writer.writerow(MESSAGE_HEADERS)
    for idx, msg in enumerate(messages, start=1):
        writer.writerow(_message_row_values(msg, clean_bates, idx))
    return text_buf.getvalue().encode("utf-8-sig")
