"""Elnor exporter tests: monochrome Bates PDF (12h AM/PM + UTC), RSMF 2.0, Excel & CSV."""

from __future__ import annotations

import base64
import csv
import io
import json
import re
import zipfile
import zlib
from email import policy
from email.parser import BytesParser

from fastapi.testclient import TestClient
from openpyxl import load_workbook


def _extract_pdf_streams_text(pdf_bytes: bytes) -> str:
    """Decompress ReportLab FlateDecode / ASCII85Decode PDF streams via stdlib."""
    chunks: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)endstream", pdf_bytes, re.DOTALL):
        raw_stream = match.group(1).strip(b"\r\n")
        try:
            chunks.append(zlib.decompress(raw_stream).decode("latin-1", errors="ignore"))
            continue
        except Exception:
            pass
        try:
            decoded85 = base64.a85decode(raw_stream, adobe=True)
            chunks.append(zlib.decompress(decoded85).decode("latin-1", errors="ignore"))
        except Exception:
            chunks.append(raw_stream.decode("latin-1", errors="ignore"))
    return "\n".join(chunks)


def test_pdf_exhibit_elnor_multi_custodian_and_bates_stamps(client: TestClient) -> None:
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    msgs = client.get(f"/api/cases/{case_id}/messages").json()["messages"]
    target_msg = next(m for m in msgs if "4,85,000" in m["body"])
    client.patch(
        f"/api/messages/{target_msg['id']}",
        json={"tags": ["Key"], "notes": "Threshold evasion admission"},
    )

    resp = client.post(
        f"/api/cases/{case_id}/export/pdf",
        json={
            "bates_prefix": "ELN01-",
            "case_name": "Project Meridian — Exhibit A",
            "matter_number": "ELN-2026-0419",
            "examiner": "R. Deshmukh, CFE",
            "include_notes": True,
            "include_tags": True,
            "only_tagged": False,
        },
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    pdf_bytes = resp.content
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 15_000

    stream_text = _extract_pdf_streams_text(pdf_bytes)
    assert "ELNOR" in stream_text
    assert "ELN01-00001" in stream_text
    assert "ELN01-00002" in stream_text
    assert "ELN-2026-0419" in stream_text
    assert "Page 1 of" in stream_text
    assert "BSA 2023" in stream_text
    assert "MISSING_MEDIA" in stream_text
    assert "Threshold evasion admission" in stream_text
    # 12-hour AM/PM local format + ISO-8601 UTC metadata preserved
    assert (" AM Local" in stream_text or " PM Local" in stream_text)
    assert "Z" in stream_text

    # Single-source, tagged + context window PDF export with Audit Log appendix
    tg_src = next(s for s in case["sources"] if s["source_platform"] == "telegram")
    scoped = client.post(
        f"/api/cases/{case_id}/export/pdf",
        json={
            "bates_prefix": "TG-",
            "source_id": tg_src["id"],
            "include_audit_log": True,
        },
    )
    assert scoped.status_code == 200
    assert "TG-00001" in _extract_pdf_streams_text(scoped.content)

    # Tagged-only with ±2 context messages includes neighboring messages
    ctx_pdf = client.post(
        f"/api/cases/{case_id}/export/pdf",
        json={
            "bates_prefix": "CTX-",
            "only_tagged": True,
            "context_window": 2,
            "include_audit_log": True,
        },
    )
    assert ctx_pdf.status_code == 200
    ctx_streams = _extract_pdf_streams_text(ctx_pdf.content)
    assert "CTX-00001" in ctx_streams
    assert "CTX-00003" in ctx_streams


def test_rsmf_package_elnor_multi_conversation(client: TestClient) -> None:
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    resp = client.post(
        f"/api/cases/{case_id}/export/rsmf",
        json={"only_tagged": False},
    )
    assert resp.status_code == 200
    assert "message/rfc822" in resp.headers["content-type"]

    msg = BytesParser(policy=policy.default).parsebytes(resp.content)
    assert msg["X-RSMF-Version"] == "2.0.0"
    assert msg["X-RSMF-Generator"] == "Elnor"
    assert msg["X-RSMF-EventCount"] == "39"
    assert msg["X-RSMF-BeginDate"].endswith("Z")
    assert msg["X-RSMF-EndDate"].endswith("Z")

    attachments = list(msg.iter_attachments())
    assert len(attachments) == 1
    assert attachments[0].get_filename() == "rsmf.zip"

    zip_bytes = attachments[0].get_payload(decode=True)
    assert zip_bytes is not None

    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = set(zf.namelist())
        assert "rsmf_manifest.json" in names
        manifest = json.loads(zf.read("rsmf_manifest.json").decode("utf-8"))

        assert manifest["version"] == "2.0.0"
        assert len(manifest["conversations"]) == 2
        platforms = {c["platform"] for c in manifest["conversations"]}
        assert platforms == {"WhatsApp", "Telegram"}
        assert len(manifest["events"]) == 39

        embedded = [
            att for ev in manifest["events"] for att in ev.get("attachments", [])
        ]
        assert len(embedded) == 6  # 3 PNGs + 1 WAV + 1 PDF + 1 XLSX across WhatsApp & Telegram
        for att in embedded:
            assert att["id"] in names
            assert len(zf.read(att["id"])) == att["size"]


def test_excel_and_csv_include_custodian_and_chat_source(client: TestClient) -> None:
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    msgs = client.get(f"/api/cases/{case_id}/messages").json()["messages"]
    target = next(m for m in msgs if "4,85,000" in m["body"])
    client.patch(
        f"/api/messages/{target['id']}",
        json={"tags": ["Hot / Key", "Privileged"], "notes": "Reviewed split bill"},
    )

    xlsx_resp = client.post(
        f"/api/cases/{case_id}/export/excel",
        json={
            "format": "xlsx",
            "only_tagged": False,
            "bates_prefix": "AUD-",
            "include_ai_appendix": True,
            "include_audit_log": True,
        },
    )
    assert xlsx_resp.status_code == 200
    assert "spreadsheetml" in xlsx_resp.headers["content-type"]

    wb = load_workbook(io.BytesIO(xlsx_resp.content))
    assert wb.sheetnames == ["Messages", "Hash_Manifest", "Exceptions", "AI_Findings", "Audit_Log"]

    ws_msg = wb["Messages"]
    assert ws_msg.freeze_panes == "A2"
    headers = [cell.value for cell in ws_msg[1]]
    assert headers == [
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
    assert ws_msg.max_row == 40  # header + 39 messages
    assert ws_msg["B2"].value == "AUD-00001"
    # Verify Local_Timestamp uses 12h AM/PM while UTC_Timestamp preserves ISO-8601
    assert (" AM" in str(ws_msg["F2"].value) or " PM" in str(ws_msg["F2"].value))
    assert str(ws_msg["G2"].value).endswith("Z")
    custodians_col = {ws_msg.cell(r, 4).value for r in range(2, ws_msg.max_row + 1)}
    assert custodians_col == {"Neha Kulkarni", "Vikram Rao"}

    ws_hash = wb["Hash_Manifest"]
    # header + 2 source ZIPs + 1 reference doc + 8 extracted files (6 WA + 2 TG)
    assert ws_hash.max_row == 12

    ws_exc = wb["Exceptions"]
    assert ws_exc.max_row == 2
    assert ws_exc["B2"].value == "MISSING_MEDIA"
    assert ws_exc["E2"].value == "IMG-20261204-WA0009.jpg"

    # Tagged-only with ±2 context window exports subset with Context_Type markers
    ctx_xlsx = client.post(
        f"/api/cases/{case_id}/export/excel",
        json={"format": "xlsx", "only_tagged": True, "context_window": 2, "bates_prefix": "CTX-"},
    )
    assert ctx_xlsx.status_code == 200
    ctx_wb = load_workbook(io.BytesIO(ctx_xlsx.content))
    ctx_ws = ctx_wb["Messages"]
    ctx_types = {ctx_ws.cell(r, 3).value for r in range(2, ctx_ws.max_row + 1)}
    assert ctx_types == {"Primary", "Context"}

    csv_resp = client.post(
        f"/api/cases/{case_id}/export/excel",
        json={"format": "csv", "only_tagged": False, "bates_prefix": "AUD-"},
    )
    assert csv_resp.status_code == 200
    assert csv_resp.content.startswith(b"\xef\xbb\xbf")

    decoded = csv_resp.content.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(decoded)))
    assert len(rows) == 40
    assert rows[0] == headers
    body_idx = headers.index("Body")
    assert any("₹4,85,000" in r[body_idx] for r in rows[1:])
