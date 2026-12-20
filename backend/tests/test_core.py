"""Elnor core tests: security, previewer, ETA progress/cancel, auto pipeline & Gemma AI."""

from __future__ import annotations

import hashlib
import io
import json
import os
import stat
import zipfile
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image


def _make_1x1_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), color=(255, 255, 255)).save(buf, format="PNG")
    return buf.getvalue()


def _make_zip(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in entries.items():
            zf.writestr(name, content)
    return buf.getvalue()


def test_health_and_elnor_db_path(client: TestClient, isolated_env: Path) -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "app": "Elnor", "version": "1.0.0"}
    assert (isolated_env / "elnor.db").is_file()


def test_create_case_custodians_and_multi_zip_upload(
    client: TestClient, isolated_env: Path
) -> None:
    create_resp = client.post(
        "/api/cases",
        json={
            "name": "Apex Logistics Inquiry",
            "matter_number": "VR-2026-101",
            "examiner": "S. Mehta",
            "background": "Reviewing multi-channel procurement approvals.",
            "timezone": "Asia/Kolkata",
            "custodians": [
                {"name": "Priya Sharma", "role": "Buyer", "device_label": "iPhone 15"},
                {"name": "Rohan Das", "role": "Logistics Mgr", "device_label": "Pixel 9"},
            ],
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    case = create_resp.json()
    case_id = case["id"]
    assert case["matter_number"] == "VR-2026-101"
    assert len(case["custodians"]) == 2

    cust_priya = next(c["id"] for c in case["custodians"] if c["name"] == "Priya Sharma")
    cust_rohan = next(c["id"] for c in case["custodians"] if c["name"] == "Rohan Das")

    # Add and delete a temporary third custodian
    extra = client.post(
        f"/api/cases/{case_id}/custodians",
        json={"name": "Temp Witness", "role": "Clerk"},
    )
    assert extra.status_code == 200
    del_cust = client.delete(f"/api/cases/{case_id}/custodians/{extra.json()['id']}")
    assert del_cust.status_code == 200

    ios_chat = "\n".join(
        [
            "\u200e[01/12/2026, 9:15:04\u202fam] Messages and calls are end-to-end encrypted.",
            "\u200e[01/12/2026, 9:16:12\u202fpm] Priya Sharma: \u200e<attached: 00000002-PHOTO-2026-12-01.jpg>",
            "Second line continuation with ₹2,50,000 figure",
            "[01/12/2026, 10:05:00\u202fpm] Rohan Das: <Media omitted>",
            "[01/12/2026, 10:07:30\u202fpm] Rohan Das: \u200e<attached: missing-doc.pdf>",
        ]
    )
    wa_zip = _make_zip(
        {
            "_chat.txt": ios_chat.encode("utf-8"),
            "00000002-PHOTO-2026-12-01.jpg": _make_1x1_png_bytes(),
            "__MACOSX/._chat.txt": b"apple-clutter",
            ".DS_Store": b"finder-clutter",
        }
    )

    tg_payload = {
        "name": "Rohan Telegram",
        "type": "personal_chat",
        "id": 99001,
        "messages": [
            {
                "id": 100,
                "type": "service",
                "date": "2026-12-02T10:00:00",
                "date_unixtime": "1796185800",
                "actor": "Rohan Das",
                "action": "create_group",
                "title": "Vendor Backchannel",
                "text": "",
            },
            {
                "id": 101,
                "type": "message",
                "date": "2026-12-02T10:05:00",
                "date_unixtime": "1796186100",
                "from": "Rohan Das",
                "photo": "photos/invoice_scan.png",
                "text": ["Check ", {"type": "bold", "text": "Split Invoice"}, " attached."],
            },
            {
                "id": 102,
                "type": "message",
                "date": "2026-12-02T10:06:00",
                "date_unixtime": "1796186160",
                "from": "Priya Sharma",
                "reply_to_message_id": 101,
                "file": "(File not included. Change data exporting settings to download.)",
                "file_name": "challan_signed.pdf",
                "text": "Uploaded signed challan.",
            },
        ],
    }
    tg_zip = _make_zip(
        {
            "result.json": json.dumps(tg_payload).encode("utf-8"),
            "photos/invoice_scan.png": _make_1x1_png_bytes(),
        }
    )

    # Multi-file upload in one call
    up_resp = client.post(
        f"/api/cases/{case_id}/sources/upload",
        files=[
            ("files", ("ios_export.zip", wa_zip, "application/zip")),
            ("files", ("tg_export.zip", tg_zip, "application/zip")),
        ],
        data={
            "custodian_ids_json": json.dumps([cust_priya, cust_rohan]),
            "labels_json": json.dumps(["WhatsApp — Priya Phone", "Telegram — Rohan Phone"]),
        },
    )
    assert up_resp.status_code == 200, up_resp.text
    up_data = up_resp.json()
    assert len(up_data["sources"]) == 2
    assert up_data["case"]["total_messages"] == 7
    assert up_data["case"]["total_sources"] == 2
    assert up_data["case"]["total_exceptions"] == 3  # <Media omitted> + missing-doc.pdf + challan_signed.pdf

    # Unified timeline returns chronological order across both sources
    all_msgs = client.get(f"/api/cases/{case_id}/messages").json()
    assert all_msgs["total"] == 7
    assert all_msgs["messages"][0]["timestamp_utc"] <= all_msgs["messages"][-1]["timestamp_utc"]
    assert {m["source_label"] for m in all_msgs["messages"]} == {
        "WhatsApp — Priya Phone",
        "Telegram — Rohan Phone",
    }

    # Source-scoped and custodian-scoped filtering
    src_tg_id = up_data["sources"][1]["id"]
    tg_only = client.get(
        f"/api/cases/{case_id}/messages", params={"source_id": src_tg_id}
    ).json()
    assert tg_only["total"] == 3
    assert tg_only["messages"][2]["reply_to_seq"] == 2

    priya_src_only = client.get(
        f"/api/cases/{case_id}/messages", params={"custodian_id": cust_priya}
    ).json()
    assert priya_src_only["total"] == 4

    # Case background edit & timezone conversion
    patch_case = client.patch(
        f"/api/cases/{case_id}",
        json={"background": "Updated brief", "timezone": "UTC"},
    )
    assert patch_case.status_code == 200
    assert patch_case.json()["background"] == "Updated brief"
    assert patch_case.json()["timezone"] == "UTC"

    # Delete a single source
    del_src = client.delete(f"/api/cases/{case_id}/sources/{src_tg_id}")
    assert del_src.status_code == 200
    assert del_src.json()["total_sources"] == 1
    assert del_src.json()["total_messages"] == 4


def test_multi_custodian_demo_case_and_manifest(
    client: TestClient, isolated_env: Path
) -> None:
    resp = client.post("/api/cases/demo")
    assert resp.status_code == 200, resp.text
    case = resp.json()
    case_id = case["id"]

    assert case["name"] == "Project Meridian — Procurement Audit"
    assert case["matter_number"] == "ELN-2026-0419"
    assert case["total_custodians"] == 2
    assert case["total_sources"] == 2
    assert case["total_messages"] == 39  # 27 WhatsApp + 12 Telegram
    assert case["total_documents"] == 1
    assert case["total_exceptions"] == 1
    assert case["audio_count"] == 1

    # Verify automatic background media pipeline ran OCR + Audio + Embeddings on Demo load!
    idx_status = client.get(f"/api/cases/{case_id}/indexing/status").json()
    assert idx_status["overall_status"] == "completed", idx_status
    assert idx_status["overall_percent"] == 100
    assert idx_status["ocr"]["completed"] >= 5
    assert idx_status["audio"]["completed"] == 1
    assert idx_status["embeddings_indexed"] > 0

    ocr_hit = client.get(
        f"/api/cases/{case_id}/messages", params={"q": "904128837412"}
    ).json()
    assert ocr_hit["total"] >= 1

    voice_hit = client.get(
        f"/api/cases/{case_id}/messages", params={"q": "CFO approval"}
    ).json()
    assert any(m["attachment_name"] == "PTT-20261203-WA0004.wav" for m in voice_hit["messages"])

    manifest = client.get(f"/api/cases/{case_id}/manifest").json()
    assert len(manifest["sources"]) == 2
    for src in manifest["sources"]:
        preserved = (
            isolated_env
            / "cases"
            / case_id
            / "sources"
            / src["id"]
            / "source"
            / src["source_filename"]
        )
        assert preserved.is_file()
        assert hashlib.sha256(preserved.read_bytes()).hexdigest() == src["source_sha256"]
        # Immutable evidence file mode: read-only
        assert not (preserved.stat().st_mode & stat.S_IWUSR)

    # Stream media from Telegram subfolder source cleanly
    tg_src = next(s for s in manifest["sources"] if s["source_platform"] == "telegram")
    media_resp = client.get(
        f"/api/sources/{tg_src['id']}/media/photos/challan_override_note.png"
    )
    assert media_resp.status_code == 200
    assert media_resp.headers["content-type"].startswith("image/png")

    # Search FTS5 across both sources & notes
    res_split = client.get(f"/api/cases/{case_id}/messages", params={"q": "4,85,000"}).json()
    assert res_split["total"] >= 4

    target_msg = res_split["messages"][0]
    patched = client.patch(
        f"/api/messages/{target_msg['id']}",
        json={"tags": ["Key", "Privileged"], "notes": "Threshold evasion verified"},
    ).json()
    assert patched["tags"] == ["Key", "Privileged"]

    # Note + tag search & FTS5 sanitization with special chars (- " ₹ : /)
    note_hits = client.get(
        f"/api/cases/{case_id}/messages", params={"q": "evasion", "tag": "Key"}
    ).json()
    assert note_hits["total"] == 1

    for tricky_q in ['-foo', '"unclosed', '₹4,85,000', 'UTR:904128837412', 'a/b-c']:
        tricky_resp = client.get(
            f"/api/cases/{case_id}/messages", params={"q": tricky_q}
        )
        assert tricky_resp.status_code == 200, f"FTS5 failed on {tricky_q}: {tricky_resp.text}"

    # Demo case includes Corporate Fraud coding groups, objective, entities, and allegations
    assert len(case["coding_groups"]) == 3
    assert case["coding_groups"][0]["group_name"] == "Responsiveness"
    assert len(case["target_companies"]) >= 1
    assert len(case["allegations"]) >= 1

    # Delete entire case cleans up DB and workspace
    assert client.delete(f"/api/cases/{case_id}").status_code == 200
    assert client.get("/api/cases").json() == []


def test_security_token_auth_zip_bomb_and_tamper_detection(
    isolated_env: Path,
) -> None:
    from main import app

    # 1. Unauthenticated / invalid-token requests must be rejected with 401
    with TestClient(app) as unauth_client:
        assert unauth_client.get("/api/health").status_code == 200
        assert unauth_client.get("/api/cases").status_code == 401
        assert unauth_client.post("/api/cases/demo").status_code == 401

    with TestClient(app, headers={"X-Elnor-Token": "wrong-token"}) as bad_client:
        assert bad_client.get("/api/cases").status_code == 401

    valid_tok = os.environ["ELNOR_API_TOKEN"]
    with TestClient(app, headers={"X-Elnor-Token": valid_tok}) as auth_client:
        case = auth_client.post("/api/cases/demo").json()
        case_id = case["id"]

        # Media query token auth works cleanly for <img>/<audio> and blocks invalid tokens
        tg_src = next(s for s in case["sources"] if s["source_platform"] == "telegram")
        with TestClient(app) as raw_client:
            assert (
                raw_client.get(
                    f"/api/sources/{tg_src['id']}/media/photos/challan_override_note.png"
                ).status_code
                == 401
            )
            assert (
                raw_client.get(
                    f"/api/sources/{tg_src['id']}/media/photos/challan_override_note.png",
                    params={"token": "bad"},
                ).status_code
                == 401
            )
            ok_media = raw_client.get(
                f"/api/sources/{tg_src['id']}/media/photos/challan_override_note.png",
                params={"token": valid_tok},
            )
            assert ok_media.status_code == 200

        # 2. Zip-bomb rejection (>1MB uncompressed and >100:1 compression ratio)
        bomb_zip = _make_zip(
            {
                "_chat.txt": b"01/12/2026, 10:00 - A: hi\n",
                "payload.bin": b"\x00" * (2 * 1024 * 1024),
            }
        )
        bomb_resp = auth_client.post(
            f"/api/cases/{case_id}/sources/upload",
            files=[("files", ("bomb.zip", bomb_zip, "application/zip"))],
        )
        assert bomb_resp.status_code == 400
        assert "zip-bomb" in bomb_resp.json()["detail"].lower()

        # 3. Symlink entry rejection
        sym_buf = io.BytesIO()
        with zipfile.ZipFile(sym_buf, "w") as zf:
            zi = zipfile.ZipInfo("evil_link")
            zi.create_system = 3
            zi.external_attr = (0o120777 << 16)
            zf.writestr(zi, b"/etc/passwd")
        sym_resp = auth_client.post(
            f"/api/cases/{case_id}/sources/upload",
            files=[("files", ("sym.zip", sym_buf.getvalue(), "application/zip"))],
        )
        assert sym_resp.status_code == 400
        assert "symbolic link" in sym_resp.json()["detail"].lower()

        # 4. Tamper detection: modifying preserved source archive fails export integrity check
        preserved = (
            isolated_env
            / "cases"
            / case_id
            / "sources"
            / tg_src["id"]
            / "source"
            / tg_src["source_filename"]
        )
        os.chmod(preserved, 0o644)
        with preserved.open("ab") as fh:
            fh.write(b"TAMPER")
        tampered_export = auth_client.post(
            f"/api/cases/{case_id}/export/pdf",
            json={"bates_prefix": "ELN01-"},
        )
        assert tampered_export.status_code == 409
        assert "integrity" in tampered_export.json()["detail"].lower()


def test_zip_slip_and_unsupported_format_rejected(client: TestClient) -> None:
    case_id = client.post("/api/cases", json={"name": "Security Check"}).json()["id"]

    evil_zip = _make_zip({"../../outside.txt": b"pwned", "_chat.txt": b"01/12/2026, 10:00 - A: hi"})
    resp_evil = client.post(
        f"/api/cases/{case_id}/sources/upload",
        files=[("files", ("evil.zip", evil_zip, "application/zip"))],
    )
    assert resp_evil.status_code == 400
    assert "traversal" in resp_evil.json()["detail"].lower()

    bad_zip = _make_zip({"notes.md": b"# Not a chat export"})
    resp_bad = client.post(
        f"/api/cases/{case_id}/sources/upload",
        files=[("files", ("unknown.zip", bad_zip, "application/zip"))],
    )
    assert resp_bad.status_code == 400
    assert "UNSUPPORTED_FORMAT" in resp_bad.json()["detail"]


def test_real_spoken_whisper_transcription_and_vad_retry(
    client: TestClient, monkeypatch
) -> None:
    import core.audio as audio_mod

    audio_mod._TRANSCRIBE_STATUS.clear()
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    # 1. Real faster-whisper 'base' model transcription on the spoken demo WAV
    start_resp = client.post(
        f"/api/cases/{case_id}/transcribe",
        json={"model_size": "base"},
    )
    assert start_resp.status_code == 200
    status_data = client.get(f"/api/cases/{case_id}/transcribe/status").json()
    assert status_data["status"] == "completed", status_data
    assert status_data["completed"] == 1
    assert status_data["total"] == 1

    # Verify spoken keywords are saved and searchable in FTS5!
    hits = client.get(f"/api/cases/{case_id}/messages", params={"q": "CFO approval"}).json()
    assert any(
        m["attachment_name"] == "PTT-20261203-WA0004.wav"
        and "cfo approval" in (m["transcript"] or "").lower()
        for m in hits["messages"]
    )

    # 2. Verify automatic retry with vad_filter=False when vad_filter=True returns empty
    class VadRetryModel:
        def __init__(self) -> None:
            self.calls: list[bool] = []

        def transcribe(
            self,
            path: str,
            beam_size: int = 1,
            task: str = "transcribe",
            multilingual: bool = True,
            vad_filter: bool = True,
        ):
            self.calls.append(vad_filter)
            if vad_filter:
                return [], SimpleNamespace(language="en")
            return [SimpleNamespace(text="Fallback transcript without VAD.")], SimpleNamespace(
                language="en"
            )

    retry_model = VadRetryModel()
    monkeypatch.setattr(audio_mod, "get_whisper_model", lambda size="medium": retry_model)
    monkeypatch.setattr(audio_mod, "is_model_cached", lambda size="medium": True)
    audio_mod._TRANSCRIBE_STATUS.clear()

    case2_id = client.post("/api/cases/demo").json()["id"]
    retry_model.calls.clear()
    client.post(
        f"/api/cases/{case2_id}/transcribe",
        json={"model_size": "base", "translate_to_english": True},
    )
    assert retry_model.calls == [True, False]
    msgs2 = client.get(
        f"/api/cases/{case2_id}/messages", params={"q": "Fallback transcript"}
    ).json()
    assert msgs2["total"] == 1

    # 3. Verify Hindi/multilingual transcription + English translation & FTS5 search on both
    class HindiTranslateModel:
        def __init__(self) -> None:
            self.tasks: list[str] = []

        def transcribe(
            self,
            path: str,
            beam_size: int = 1,
            task: str = "transcribe",
            multilingual: bool = True,
            vad_filter: bool = True,
        ):
            assert multilingual is True
            self.tasks.append(task)
            if task == "transcribe":
                return [SimpleNamespace(text="विक्रम, यह नकद भुगतान रोकना होगा")], SimpleNamespace(
                    language="hi"
                )
            return [
                SimpleNamespace(text="Vikram, we must halt this cash kickback payment")
            ], SimpleNamespace(language="hi")

    hi_model = HindiTranslateModel()
    monkeypatch.setattr(audio_mod, "get_whisper_model", lambda size="medium": hi_model)
    monkeypatch.setattr(audio_mod, "is_model_cached", lambda size="medium": True)
    audio_mod._TRANSCRIBE_STATUS.clear()

    case_hi_id = client.post("/api/cases/demo").json()["id"]
    hi_model.tasks.clear()
    client.post(
        f"/api/cases/{case_hi_id}/transcribe",
        json={"model_size": "medium", "translate_to_english": True},
    )
    assert hi_model.tasks == ["transcribe", "translate"]
    en_hits = client.get(
        f"/api/cases/{case_hi_id}/messages", params={"q": "cash kickback"}
    ).json()
    assert en_hits["total"] == 1
    hi_msg = en_hits["messages"][0]
    assert hi_msg["detected_language"] == "hi"
    assert "नकद भुगतान" in (hi_msg["transcript"] or "")
    assert "cash kickback" in (hi_msg["transcript_en"] or "")

    # 4. Offline/model error records AUDIO_ERROR cleanly
    def fail_model(size: str = "medium"):
        raise RuntimeError("Offline error test")

    monkeypatch.setattr(audio_mod, "get_whisper_model", fail_model)
    monkeypatch.setattr(audio_mod, "is_model_cached", lambda size="medium": False)
    audio_mod._TRANSCRIBE_STATUS.clear()

    case3_id = client.post("/api/cases/demo").json()["id"]
    client.post(f"/api/cases/{case3_id}/transcribe", json={"model_size": "medium"})
    st3 = client.get(f"/api/cases/{case3_id}/transcribe/status").json()
    assert st3["status"] == "error"
    excs = client.get(f"/api/cases/{case3_id}/exceptions").json()
    assert any(e["code"] == "AUDIO_ERROR" for e in excs)


def test_custom_coding_schema_bulk_tag_and_audit_log(client: TestClient) -> None:
    templates = client.get("/api/coding-templates").json()
    assert {t["id"] for t in templates} == {"corporate_fraud", "litigation_privilege", "minimal"}

    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    # Switch to custom schema including single-select + "Round-Tripping" (R)
    updated_groups = client.patch(
        f"/api/cases/{case_id}/coding-schema",
        json={
            "groups": [
                {
                    "group_name": "Responsiveness",
                    "selection_mode": "single",
                    "sort_order": 0,
                    "tags": [
                        {"id": "hot_key", "label": "Hot / Key", "color": "emerald", "shortcut": "H"},
                        {"id": "not_resp", "label": "Not Responsive", "color": "stone", "shortcut": "U"},
                    ],
                },
                {
                    "group_name": "Custom Issues",
                    "selection_mode": "multi",
                    "sort_order": 1,
                    "tags": [
                        {"id": "round_trip", "label": "Round-Tripping", "color": "amber", "shortcut": "R"},
                        {"id": "privileged", "label": "Privileged", "color": "violet", "shortcut": "P"},
                    ],
                },
            ]
        },
    ).json()
    assert len(updated_groups) == 2

    msgs = client.get(f"/api/cases/{case_id}/messages").json()["messages"]
    target_ids = [msgs[1]["id"], msgs[2]["id"], msgs[3]["id"]]

    # Apply Hot / Key via bulk tag, then overwrite single-select group with Not Responsive
    bulk1 = client.post(
        f"/api/cases/{case_id}/messages/bulk-tag",
        json={"message_ids": target_ids, "tag": "Hot / Key", "mode": "add"},
    ).json()
    assert bulk1["updated_count"] == 3
    assert all("Hot / Key" in m["tags"] for m in bulk1["messages"])

    bulk2 = client.post(
        f"/api/cases/{case_id}/messages/bulk-tag",
        json={"message_ids": target_ids, "tag": "Round-Tripping", "mode": "add"},
    ).json()
    assert all("Round-Tripping" in m["tags"] for m in bulk2["messages"])

    # Single-select enforcement replaces Hot / Key with Not Responsive while preserving Round-Tripping
    patched = client.patch(
        f"/api/messages/{target_ids[0]}",
        json={"tags": ["Round-Tripping", "Hot / Key", "Not Responsive"], "notes": "Checked ledger"},
    ).json()
    assert "Not Responsive" in patched["tags"]
    assert "Hot / Key" not in patched["tags"]
    assert "Round-Tripping" in patched["tags"]

    audit = client.get(f"/api/cases/{case_id}/audit-log").json()
    actions = {a["action"] for a in audit}
    assert {"CODING_SCHEMA_UPDATED", "BULK_TAG", "TAG_UPDATED", "NOTE_UPDATED"}.issubset(
        actions
    )


def test_ocr_pipeline_english_hindi_dedup_and_case_documents(
    client: TestClient, monkeypatch, tmp_path: Path
) -> None:
    import core.ocr as ocr_mod
    from PIL import Image, ImageDraw

    ocr_mod._OCR_STATUS.clear()
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    # 1. Real RapidOCR across demo PNG receipts + FTS5 search on extracted text
    start_ocr = client.post(
        f"/api/cases/{case_id}/ocr",
        json={"lang_pack": "auto", "deep_vision_ocr": False},
    )
    assert start_ocr.status_code == 200
    st = client.get(f"/api/cases/{case_id}/ocr/status").json()
    assert st["status"] == "completed", st
    assert st["completed"] >= 3

    utr_hits = client.get(
        f"/api/cases/{case_id}/messages", params={"q": "904128837412"}
    ).json()
    assert utr_hits["total"] >= 1
    assert "904128837412" in (utr_hits["messages"][0]["ocr_text"] or "")

    # 2. SHA-256 deduplication skips re-running RapidOCR when same image appears again
    wa_src = next(s for s in case["sources"] if s["source_platform"] == "whatsapp")
    inv_bytes = client.get(
        f"/api/sources/{wa_src['id']}/media/INV-2026-884.png"
    ).content
    dup_zip = _make_zip(
        {
            "_chat.txt": b"05/12/2026, 11:00 - Vikram Rao: Forwarded copy <attached: dup_inv.png>\n",
            "dup_inv.png": inv_bytes,
        }
    )
    client.post(
        f"/api/cases/{case_id}/sources/upload",
        files=[("files", ("dup.zip", dup_zip, "application/zip"))],
    )
    ocr_mod._OCR_STATUS.clear()
    client.post(f"/api/cases/{case_id}/ocr", json={"lang_pack": "auto"})
    st_dup = client.get(f"/api/cases/{case_id}/ocr/status").json()
    assert st_dup["status"] == "completed"
    assert st_dup["dedup_skipped"] >= 1

    # 3. Reference Case Document upload (plain text + generated single-page PDF)
    doc_resp = client.post(
        f"/api/cases/{case_id}/documents",
        files={
            "file": (
                "Procurement_Policy.txt",
                b"CFO approval required above INR 5,00,000. Invoice splitting prohibited.",
                "text/plain",
            )
        },
    )
    assert doc_resp.status_code == 200
    refreshed = client.get(f"/api/cases/{case_id}").json()
    assert any(d["filename"] == "Procurement_Policy.txt" and "Invoice splitting prohibited" in d["extracted_text"] for d in refreshed["documents"])

    # 4. Hindi/Devanagari synthetic image test using configured Hindi pack hook
    hindi_img_path = tmp_path / "hindi_receipt.png"
    img = Image.new("RGB", (480, 120), "white")
    draw = ImageDraw.Draw(img)
    draw.text((20, 40), "रसीद संख्या 485000", fill="black")
    img.save(hindi_img_path)

    class FakeHindiEngine:
        def __call__(self, img_bytes: bytes):
            return [[[[0, 0], [100, 0], [100, 30], [0, 30]], "रसीद संख्या 485000", 0.94]], [0.05]

    monkeypatch.setattr(ocr_mod, "_get_thread_ocr_engine", lambda lang_pack="auto": FakeHindiEngine())
    txt_hi, conf_hi = ocr_mod.extract_text_from_file(hindi_img_path, lang_pack="hindi")
    assert "रसीद" in txt_hi
    assert conf_hi > 0.9

    # 5. Corrupt image records OCR_ERROR without stopping batch
    bad_zip = _make_zip(
        {
            "_chat.txt": b"05/12/2026, 12:00 - Neha Kulkarni: <attached: broken.png>\n",
            "broken.png": b"not-a-valid-png",
        }
    )
    client.post(
        f"/api/cases/{case_id}/sources/upload",
        files=[("files", ("bad_img.zip", bad_zip, "application/zip"))],
    )
    ocr_mod._OCR_STATUS.clear()
    client.post(f"/api/cases/{case_id}/ocr", json={"lang_pack": "auto"})
    excs = client.get(f"/api/cases/{case_id}/exceptions").json()
    assert any(e["code"] == "OCR_ERROR" and e["filename"] == "broken.png" for e in excs)


def test_universal_preview_pdf_docx_xlsx_and_path_traversal(
    client: TestClient,
) -> None:
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]
    wa_src = next(s for s in case["sources"] if s["source_platform"] == "whatsapp")
    doc_id = case["documents"][0]["id"]

    # 1. PDF preview info + crisp rendered page PNG via pypdfium2
    pdf_info = client.get(
        f"/api/sources/{wa_src['id']}/preview-info/Apex_Freight_Rate_Contract.pdf"
    )
    assert pdf_info.status_code == 200, pdf_info.text
    assert pdf_info.json()["kind"] == "pdf"
    assert pdf_info.json()["page_count"] == 2

    page2 = client.get(
        f"/api/sources/{wa_src['id']}/preview/Apex_Freight_Rate_Contract.pdf",
        params={"page": 2},
    )
    assert page2.status_code == 200
    assert page2.headers["content-type"] == "image/png"
    assert page2.content.startswith(b"\x89PNG")

    # 2. XLSX multi-sheet tabular preview
    xlsx_info = client.get(
        f"/api/sources/{wa_src['id']}/preview-info/Nov_Pune_Freight_Split.xlsx"
    )
    assert xlsx_info.status_code == 200
    xlsx_data = xlsx_info.json()
    assert xlsx_data["kind"] == "xlsx"
    assert len(xlsx_data["xlsx_sheets"]) == 2
    assert xlsx_data["xlsx_sheets"][0]["name"] == "Split_Invoices"
    assert any("INV-2026-884" in row for row in xlsx_data["xlsx_sheets"][0]["rows"])

    # 3. DOCX structured headings, paragraphs, and table preview on Reference Doc
    doc_info = client.get(f"/api/cases/{case_id}/documents/{doc_id}/preview-info")
    assert doc_info.status_code == 200
    doc_data = doc_info.json()
    assert doc_data["kind"] == "docx"
    assert any(b["type"] == "heading" for b in doc_data["docx_blocks"])
    assert any(b["type"] == "table" for b in doc_data["docx_blocks"])

    # 4. Strict path traversal rejection on preview and media routes
    trav = client.get(f"/api/sources/{wa_src['id']}/preview/../../etc/passwd")
    assert trav.status_code in (400, 403, 404)
    trav2 = client.get(f"/api/sources/{wa_src['id']}/media/%2e%2e/%2e%2e/etc/passwd")
    assert trav2.status_code in (400, 403, 404)


def test_eta_tracker_and_indexing_cancel(client: TestClient) -> None:
    from core.progress import EtaTracker

    tracker = EtaTracker(alpha=0.25)
    assert tracker.eta_seconds(0, 10) is None
    tracker.record_unit(2.0)
    assert tracker.eta_seconds(1, 5) == 8
    tracker.record_unit(6.0)
    # EMA = 0.25 * 6 + 0.75 * 2 = 3.0s per unit -> 3 remaining = 9s
    assert tracker.eta_seconds(2, 5) == 9

    case = client.post("/api/cases/demo").json()
    cancel_resp = client.post(f"/api/cases/{case['id']}/indexing/cancel")
    assert cancel_resp.status_code == 200
    assert "overall_percent" in cancel_resp.json()


def test_ai_review_gemma_windows_guardrails_and_auto_notes(
    client: TestClient, monkeypatch, isolated_env: Path
) -> None:
    import core.ai_review as ai_mod
    from db import db_session

    ai_mod._AI_STATUS.clear()
    case = client.post("/api/cases/demo").json()
    case_id = case["id"]

    # Confirm legacy Ollama endpoint was cleanly removed
    assert client.get("/api/ai/ollama/models").status_code == 404

    msgs = client.get(f"/api/cases/{case_id}/messages").json()["messages"]
    split_msg = next(m for m in msgs if "4,85,000" in m["body"])
    filler_msg = next(m for m in msgs if "Phase 1" in m["body"] or m["seq_num"] == 3)

    # Verify contiguous session windowing splits >6h gaps cleanly and caps at <=12 msgs
    with db_session() as conn:
        embedded_cnt = ai_mod.embed_case_messages(case_id, conn=conn)
        assert embedded_cnt >= 20
        windows = ai_mod.build_triage_windows(
            conn=conn,
            case_id=case_id,
            triage_mode="smart",
            objective=case["objective"],
            allegations=[{"id": a["id"], "text": a["text"]} for a in case["allegations"]],
            target_companies=case["target_companies"],
            docs_text="CFO approval threshold INR 5,00,000",
        )
    assert 1 <= len(windows) <= 12
    assert all(1 <= len(w) <= 12 for w in windows)
    assert all(not m["is_system"] for w in windows for m in w)

    # Stub local GGUF download + completion testing:
    # 1. Valid finding with $ typo -> guardrail restores ₹
    # 2. Mismatched sender -> guardrail drops misattribution
    # 3. Hallucinated message_id -> dropped
    fake_gguf = isolated_env / "models" / "google_gemma-3-4b-it-Q4_K_M.gguf"
    fake_gguf.parent.mkdir(parents=True, exist_ok=True)
    fake_gguf.write_bytes(b"GGUF" + b"\x00" * (2 * 1024 * 1024))
    monkeypatch.setattr(ai_mod, "_download_gguf_resumable", lambda cid, mid, ev: fake_gguf)

    def fake_completion(**kwargs):
        if kwargs.get("expect_json"):
            return json.dumps(
                {
                    "findings": [
                        {
                            "message_id": split_msg["id"],
                            "sender": split_msg["sender"],
                            "allegation_id": "A1",
                            "stance": "supports",
                            "relevance": "high",
                            "suggested_tag": "Invoice Splitting",
                            "rationale": "Instructs vendor to split invoice into two $4,85,000 bills.",
                            "suggested_note": "Explicitly directs splitting the freight invoice into two ₹4,85,000 bills below the ₹5,00,000 CFO threshold.",
                        },
                        {
                            "message_id": filler_msg["id"],
                            "sender": "Wrong Person Entirely",
                            "allegation_id": "A1",
                            "stance": "supports",
                            "relevance": "high",
                            "suggested_tag": "Invoice Splitting",
                            "rationale": "Misattributed sender must be dropped.",
                            "suggested_note": "Should not appear.",
                        },
                        {
                            "message_id": 999999,
                            "sender": "Ghost",
                            "allegation_id": "A1",
                            "stance": "supports",
                            "relevance": "high",
                            "suggested_tag": "NonExistentTag",
                            "rationale": "Hallucinated ID should be discarded.",
                            "suggested_note": "Should not appear.",
                        },
                    ]
                }
            )
        return f"### A1 Findings\nSplit billing confirmed at [MSG #{split_msg['seq_num']}]."

    monkeypatch.setattr(ai_mod, "_call_chat_completion", fake_completion)

    start_resp = client.post(
        f"/api/cases/{case_id}/ai/start",
        json={"triage_mode": "smart", "model_id": "gemma-3-4b-it"},
    )
    assert start_resp.status_code == 200
    status = client.get(f"/api/cases/{case_id}/ai/status").json()
    assert status["status"] == "completed", status
    assert status["percent"] == 100
    assert status["summary"] is not None
    assert f"MSG #{split_msg['seq_num']}" in status["summary"]["summary_text"]

    assert all(f["message_id"] != 999999 for f in status["findings"])
    target_finding = next(f for f in status["findings"] if f["message_id"] == split_msg["id"])
    assert target_finding["suggested_tag"] == "Invoice Splitting"
    assert target_finding["stance"] == "Supports"
    # Currency preservation converted $4,85,000 -> ₹4,85,000 automatically
    assert "₹4,85,000" in target_finding["rationale"]
    assert "suggested_note" in target_finding and "₹5,00,000" in target_finding["suggested_note"]

    # Context endpoint returns ±2 surrounding messages cleanly
    ctx_resp = client.get(
        f"/api/cases/{case_id}/messages/{split_msg['id']}/context",
        params={"window": 2},
    )
    assert ctx_resp.status_code == 200
    assert len(ctx_resp.json()) >= 3

    # Accept applies suggested tag AND auto-populates nuanced Reviewer Notes
    accepted = client.post(
        f"/api/cases/{case_id}/ai/findings/{target_finding['id']}/accept"
    ).json()
    assert accepted["status"] == "accepted"

    after_msgs = client.get(f"/api/cases/{case_id}/messages").json()["messages"]
    updated_split = next(m for m in after_msgs if m["id"] == split_msg["id"])
    assert "Invoice Splitting" in updated_split["tags"]
    assert "[AI Review · A1]:" in updated_split["notes"]

    audit = client.get(f"/api/cases/{case_id}/audit-log").json()
    assert any(a["action"] == "AI_ACCEPTED" for a in audit)
