"""Telegram Desktop result.json export parser."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any
from zoneinfo import ZoneInfo

from core.parsers import build_file_lookup, utc_now_iso


def _flatten_telegram_text(text_field: Any) -> str:
    """Flatten Telegram text string or entity-fragment list into plain UTF-8 text."""
    if text_field is None:
        return ""
    if isinstance(text_field, str):
        return text_field
    if isinstance(text_field, list):
        parts: list[str] = []
        for item in text_field:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                parts.append(str(item.get("text", "")))
        return "".join(parts)
    return str(text_field)


def _format_service_body(msg: dict[str, Any]) -> str:
    """Synthesize readable text for Telegram service/system events."""
    actor = str(msg.get("actor") or "System")
    action = str(msg.get("action") or "event")
    if action == "create_group":
        title = msg.get("title") or ""
        return f"{actor} created group '{title}'".strip()
    if action == "invite_members":
        members = ", ".join(str(m) for m in (msg.get("members") or []))
        return f"{actor} added {members}".strip()
    if action == "pin_message":
        return f"{actor} pinned a message"
    return f"{actor}: {action.replace('_', ' ')}"


def _parse_telegram_timestamp(
    msg: dict[str, Any], tz: ZoneInfo
) -> tuple[str, str, str] | None:
    """Parse Telegram date_unixtime or ISO-8601 date into (raw, local, utc)."""
    date_raw = msg.get("date")
    unix_raw = msg.get("date_unixtime")
    raw_str = str(date_raw or unix_raw or "")

    if unix_raw is not None and str(unix_raw).strip() != "":
        try:
            utc_dt = datetime.fromtimestamp(int(unix_raw), tz=timezone.utc)
            local_dt = utc_dt.astimezone(tz)
            return raw_str, local_dt.isoformat(), utc_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        except (ValueError, OverflowError, OSError):
            pass

    if date_raw:
        try:
            parsed = datetime.fromisoformat(str(date_raw))
            if parsed.tzinfo is None:
                local_dt = parsed.replace(tzinfo=tz)
            else:
                local_dt = parsed.astimezone(tz)
            utc_dt = local_dt.astimezone(timezone.utc)
            return raw_str, local_dt.isoformat(), utc_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        except ValueError:
            pass

    return None


def _resolve_telegram_attachment(
    ref: str,
    json_rel_dir: str,
    by_rel_lower: dict[str, dict[str, Any]],
    by_name_lower: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    """Resolve a Telegram photo/file path against the case file manifest."""
    clean_ref = ref.replace("\\", "/").lstrip("./")
    candidates = [clean_ref.lower()]
    if json_rel_dir:
        joined = str(PurePosixPath(json_rel_dir) / clean_ref).lower()
        candidates.insert(0, joined)

    for candidate in candidates:
        if candidate in by_rel_lower:
            return by_rel_lower[candidate]

    base_lower = Path(clean_ref).name.lower()
    return by_name_lower.get(base_lower)


def parse_telegram_chat(
    json_path: Path,
    files: list[dict[str, Any]],
    timezone_name: str = "Asia/Kolkata",
    extracted_dir: Path | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse a Telegram Desktop result.json export into messages and exceptions."""
    tz = ZoneInfo(timezone_name)
    raw_data = json.loads(json_path.read_text(encoding="utf-8", errors="replace"))

    if isinstance(raw_data, dict) and isinstance(raw_data.get("messages"), list):
        raw_messages = raw_data["messages"]
    elif (
        isinstance(raw_data, dict)
        and isinstance(raw_data.get("chats"), dict)
        and isinstance(raw_data["chats"].get("list"), list)
        and raw_data["chats"]["list"]
    ):
        raw_messages = raw_data["chats"]["list"][0].get("messages", [])
    else:
        raise ValueError("Invalid Telegram result.json structure: missing 'messages' list.")

    json_rel_dir = ""
    if extracted_dir is not None:
        try:
            rel_parent = json_path.parent.relative_to(extracted_dir).as_posix()
            json_rel_dir = "" if rel_parent == "." else rel_parent
        except ValueError:
            json_rel_dir = ""

    by_rel_lower, by_name_lower = build_file_lookup(files)
    ext_to_seq: dict[str, int] = {}
    for idx, msg in enumerate(raw_messages, start=1):
        if isinstance(msg, dict) and msg.get("id") is not None:
            ext_to_seq[str(msg["id"])] = idx

    messages: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []

    for seq_num, msg in enumerate(raw_messages, start=1):
        if not isinstance(msg, dict):
            exceptions.append(
                {
                    "code": "PARSE_WARNING",
                    "severity": "WARNING",
                    "message_seq": seq_num,
                    "filename": json_path.name,
                    "detail": f"Skipped non-object entry at message #{seq_num}.",
                    "raw_line": str(msg),
                    "logged_utc": utc_now_iso(),
                }
            )
            continue

        msg_type = str(msg.get("type") or "message")
        is_system = 1 if msg_type == "service" else 0
        sender = "System" if is_system else str(msg.get("from") or msg.get("actor") or "Unknown")

        body = _flatten_telegram_text(msg.get("text"))
        if is_system and not body.strip():
            body = _format_service_body(msg)

        raw_line = json.dumps(msg, ensure_ascii=False)
        parsed_ts = _parse_telegram_timestamp(msg, tz)
        if parsed_ts is None:
            fallback_utc = datetime(1970, 1, 1, tzinfo=timezone.utc)
            ts_raw = str(msg.get("date") or msg.get("date_unixtime") or "")
            ts_local = fallback_utc.astimezone(tz).isoformat()
            ts_utc = "1970-01-01T00:00:00Z"
            exceptions.append(
                {
                    "code": "PARSE_WARNING",
                    "severity": "WARNING",
                    "message_seq": seq_num,
                    "filename": json_path.name,
                    "detail": f"Unparseable Telegram timestamp at message #{seq_num}.",
                    "raw_line": raw_line,
                    "logged_utc": utc_now_iso(),
                }
            )
        else:
            ts_raw, ts_local, ts_utc = parsed_ts

        attachment_name: str | None = None
        attachment_rel_path: str | None = None
        attachment_mime: str | None = None
        attachment_sha256: str | None = None
        attachment_missing = 0

        media_ref = msg.get("photo") or msg.get("file")
        if isinstance(media_ref, str) and media_ref.strip():
            ref_str = media_ref.strip()
            omitted_by_tg = ref_str.startswith("(File not included")
            matched = (
                None
                if omitted_by_tg
                else _resolve_telegram_attachment(ref_str, json_rel_dir, by_rel_lower, by_name_lower)
            )
            if matched is not None:
                attachment_name = matched["filename"]
                attachment_rel_path = matched["relative_path"]
                attachment_mime = matched["mime_type"]
                attachment_sha256 = matched["sha256"]
            else:
                fallback_name = str(msg.get("file_name") or Path(ref_str).name or ref_str)
                attachment_name = fallback_name
                attachment_missing = 1
                exceptions.append(
                    {
                        "code": "MISSING_MEDIA",
                        "severity": "WARNING",
                        "message_seq": seq_num,
                        "filename": fallback_name,
                        "detail": (
                            f"Telegram attachment '{fallback_name}' missing or not included in export "
                            f"at message #{seq_num}."
                        ),
                        "raw_line": raw_line,
                        "logged_utc": utc_now_iso(),
                    }
                )

        reply_ext = msg.get("reply_to_message_id")
        reply_to_seq = ext_to_seq.get(str(reply_ext)) if reply_ext is not None else None

        messages.append(
            {
                "seq_num": seq_num,
                "external_id": str(msg["id"]) if msg.get("id") is not None else None,
                "source_platform": "telegram",
                "sender": sender,
                "is_custodian": 0,
                "is_system": is_system,
                "timestamp_raw": ts_raw,
                "timestamp_local": ts_local,
                "timestamp_utc": ts_utc,
                "body": body,
                "raw_line": raw_line,
                "attachment_name": attachment_name,
                "attachment_rel_path": attachment_rel_path,
                "attachment_mime": attachment_mime,
                "attachment_sha256": attachment_sha256,
                "attachment_missing": attachment_missing,
                "reply_to_seq": reply_to_seq,
            }
        )

    return messages, exceptions
