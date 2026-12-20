"""Standards-compliant Relativity Short Message Format (.rsmf 2.0) packager for Elnor."""

from __future__ import annotations

import io
import json
import zipfile
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from models import CaseSummary


def _unique_zip_name(candidate: str, used: set[str]) -> str:
    base = Path(candidate).name or "attachment.bin"
    if base not in used:
        used.add(base)
        return base
    stem = Path(base).stem
    suffix = Path(base).suffix
    idx = 2
    while f"{stem}_{idx}{suffix}" in used:
        idx += 1
    unique = f"{stem}_{idx}{suffix}"
    used.add(unique)
    return unique


def build_rsmf_package(
    case: CaseSummary,
    messages: list[dict[str, Any]],
) -> bytes:
    """Build an RFC-5322 .rsmf 2.0 envelope containing rsmf.zip and rsmf_manifest.json."""
    participants_list: list[dict[str, str]] = []
    participant_ids: dict[str, str] = {}

    conversations_map: dict[str, dict[str, Any]] = {}
    conv_participants: dict[str, set[str]] = {}

    for msg in messages:
        sender = msg["sender"]
        if sender not in participant_ids:
            pid = f"P{len(participants_list) + 1}"
            participant_ids[sender] = pid
            participants_list.append({"id": pid, "display": sender})

        src_id = msg["evidence_source_id"]
        if src_id not in conversations_map:
            cid = f"C{len(conversations_map) + 1}"
            platform_display = "WhatsApp" if msg["source_platform"] == "whatsapp" else "Telegram"
            conversations_map[src_id] = {
                "id": cid,
                "display": msg.get("source_label") or case.name,
                "platform": platform_display,
                "type": "group",
                "participants": [],
            }
            conv_participants[src_id] = set()
        conv_participants[src_id].add(participant_ids[sender])

    if not conversations_map:
        conversations_map["default"] = {
            "id": "C1",
            "display": case.name,
            "platform": "WhatsApp",
            "type": "group",
            "participants": [],
        }
        conv_participants["default"] = set()

    for src_id, conv in conversations_map.items():
        pids = sorted(conv_participants[src_id])
        conv["participants"] = pids
        non_sys = [
            p for p in participants_list if p["id"] in pids and p["display"] != "System"
        ]
        conv["type"] = "group" if len(non_sys) > 2 else "direct"

    events: list[dict[str, Any]] = []
    attached_entries: list[tuple[str, Path]] = []
    used_zip_names: set[str] = {"rsmf_manifest.json"}
    msg_id_map: dict[tuple[str, int], str] = {}

    for idx, msg in enumerate(messages, start=1):
        event_id = f"M{idx}"
        msg_id_map[(msg["evidence_source_id"], msg["seq_num"])] = event_id

    for idx, msg in enumerate(messages, start=1):
        event_id = f"M{idx}"
        body_text = msg["body"] or ""
        if msg.get("transcript"):
            body_text = (
                f"{body_text}\n\n[Voice Note Transcript]: {msg['transcript']}"
                if body_text
                else f"[Voice Note Transcript]: {msg['transcript']}"
            )
        if msg.get("attachment_missing") and msg.get("attachment_name"):
            note = f"[MISSING ATTACHMENT: {msg['attachment_name']}]"
            body_text = f"{body_text}\n{note}" if body_text else note

        conv_id = conversations_map[msg["evidence_source_id"]]["id"]
        event: dict[str, Any] = {
            "id": event_id,
            "type": "disclaimer" if msg["is_system"] else "message",
            "conversation": conv_id,
            "participant": participant_ids[msg["sender"]],
            "timestamp": msg["timestamp_utc"],
            "body": body_text,
        }
        if msg.get("reply_to_seq"):
            parent_id = msg_id_map.get((msg["evidence_source_id"], msg["reply_to_seq"]))
            if parent_id:
                event["parent"] = parent_id

        att_name = msg.get("attachment_name")
        att_rel = msg.get("attachment_rel_path")
        extracted_root = Path(msg["extracted_dir"]).resolve()
        if att_name and not msg.get("attachment_missing") and att_rel:
            media_path = (extracted_root / att_rel).resolve()
            if media_path.is_relative_to(extracted_root) and media_path.is_file():
                zip_entry = _unique_zip_name(att_name, used_zip_names)
                attached_entries.append((zip_entry, media_path))
                event["attachments"] = [
                    {
                        "id": zip_entry,
                        "display": att_name,
                        "size": media_path.stat().st_size,
                    }
                ]

        events.append(event)

    manifest = {
        "version": "2.0.0",
        "participants": participants_list,
        "conversations": list(conversations_map.values()),
        "events": events,
    }

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "rsmf_manifest.json",
            json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"),
        )
        for zip_entry, disk_path in attached_entries:
            zf.write(disk_path, arcname=zip_entry)

    first_utc = messages[0]["timestamp_utc"] if messages else case.created_utc
    last_utc = messages[-1]["timestamp_utc"] if messages else case.created_utc
    participant_names = ", ".join(p["display"] for p in participants_list) or "None"
    platforms = sorted({c["platform"] for c in conversations_map.values()})

    eml = EmailMessage()
    eml["Subject"] = f"{case.name} ({', '.join(platforms)} Export)"
    eml["From"] = "elnor@local.forensic"
    eml["To"] = "relativity-ingest@local.forensic"
    eml["X-RSMF-Version"] = "2.0.0"
    eml["X-RSMF-Generator"] = "Elnor"
    eml["X-RSMF-EventCount"] = str(len(events))
    eml["X-RSMF-BeginDate"] = first_utc
    eml["X-RSMF-EndDate"] = last_utc

    summary_body = (
        f"Elnor Relativity Short Message Format (RSMF 2.0) Package\n"
        f"Case: {case.name}\n"
        f"Matter Number: {case.matter_number or 'N/A'}\n"
        f"Platforms: {', '.join(platforms)}\n"
        f"Participants: {participant_names}\n"
        f"Date Span (UTC): {first_utc} -> {last_utc}\n"
        f"Event Count: {len(events)}\n"
    )
    eml.set_content(summary_body, subtype="plain", charset="utf-8")
    eml.add_attachment(
        zip_buf.getvalue(),
        maintype="application",
        subtype="zip",
        filename="rsmf.zip",
    )
    return eml.as_bytes()
