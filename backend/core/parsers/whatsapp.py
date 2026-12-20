"""WhatsApp Android and iOS chat export parser with zero-silent-drop tracking."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from core.parsers import build_file_lookup, utc_now_iso

INVISIBLE_CHARS = "\u200e\u200f\ufeff\u202a\u202b\u202c\u202d\u202e"
INVISIBLE_TRANS = str.maketrans("", "", INVISIBLE_CHARS)
SPACE_TRANS = str.maketrans({"\u202f": " ", "\u00a0": " "})

ANDROID_LINE_RE = re.compile(
    r"^(\d{1,2}/\d{1,2}/\d{2,4}),\s(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[apAP][mM])?)\s-\s(.*)$"
)
IOS_LINE_RE = re.compile(
    r"^\[(\d{1,2}/\d{1,2}/\d{2,4}),\s(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[apAP][mM])?)\]\s(.*)$"
)

ANDROID_ATTACH_RE = re.compile(
    r'([^\s<>:"/\\|?*]+\.(?:jpg|jpeg|png|webp|gif|pdf|opus|ogg|m4a|mp3|wav|mp4|mov|docx|xlsx))\s*\(file attached\)',
    re.IGNORECASE,
)
IOS_ATTACH_RE = re.compile(r"<attached:\s*([^>]+)>", re.IGNORECASE)
OMITTED_MEDIA_RE = re.compile(
    r"<(?:Media|image|audio|video|sticker|GIF|document)\s+omitted>", re.IGNORECASE
)


def _clean_for_match(line: str) -> str:
    return line.translate(INVISIBLE_TRANS).translate(SPACE_TRANS)


def _detect_prefer_mdy(lines: list[str]) -> bool:
    """Detect whether the file unambiguously uses MM/DD ordering rather than DD/MM."""
    saw_first_gt_12 = False
    saw_second_gt_12 = False
    for raw_line in lines:
        cleaned = _clean_for_match(raw_line)
        match = ANDROID_LINE_RE.match(cleaned) or IOS_LINE_RE.match(cleaned)
        if not match:
            continue
        date_str = match.group(1)
        parts = date_str.split("/")
        if len(parts) >= 2:
            p1, p2 = int(parts[0]), int(parts[1])
            if p1 > 12:
                saw_first_gt_12 = True
            if p2 > 12:
                saw_second_gt_12 = True
    return saw_second_gt_12 and not saw_first_gt_12


def _parse_whatsapp_timestamp(
    date_str: str, time_str: str, tz: ZoneInfo, prefer_mdy: bool
) -> tuple[str, str] | None:
    """Parse WhatsApp date/time strings into (timestamp_local, timestamp_utc)."""
    norm_time = re.sub(r"\s+", " ", time_str.strip()).upper()
    norm_time = re.sub(r"(\d)(AM|PM)$", r"\1 \2", norm_time)
    combined = f"{date_str.strip()} {norm_time}"

    dmy_formats = ["%d/%m/%Y", "%d/%m/%y"]
    mdy_formats = ["%m/%d/%Y", "%m/%d/%y"]
    date_formats = (mdy_formats + dmy_formats) if prefer_mdy else (dmy_formats + mdy_formats)
    time_formats = ["%H:%M:%S", "%H:%M", "%I:%M:%S %p", "%I:%M %p"]

    for dfmt in date_formats:
        for tfmt in time_formats:
            try:
                naive = datetime.strptime(combined, f"{dfmt} {tfmt}")
                local_dt = naive.replace(tzinfo=tz)
                utc_dt = local_dt.astimezone(timezone.utc)
                return local_dt.isoformat(), utc_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
            except ValueError:
                continue
    return None


def parse_whatsapp_chat(
    txt_path: Path,
    files: list[dict[str, Any]],
    timezone_name: str = "Asia/Kolkata",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse a WhatsApp Android or iOS .txt export into messages and exception records."""
    tz = ZoneInfo(timezone_name)
    raw_content = txt_path.read_text(encoding="utf-8", errors="replace")
    lines = raw_content.splitlines()
    prefer_mdy = _detect_prefer_mdy(lines)
    _, by_name_lower = build_file_lookup(files)

    raw_entries: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []

    for line_idx, raw_line in enumerate(lines, start=1):
        cleaned = _clean_for_match(raw_line)
        match = ANDROID_LINE_RE.match(cleaned) or IOS_LINE_RE.match(cleaned)
        if match:
            date_part, time_part, remainder = match.groups()
            if ": " in remainder:
                sender, body = remainder.split(": ", 1)
                sender = sender.strip() or "System"
                is_system = 0
            else:
                sender = "System"
                body = remainder.strip()
                is_system = 1

            raw_entries.append(
                {
                    "date_part": date_part,
                    "time_part": time_part,
                    "timestamp_raw": f"{date_part}, {time_part}",
                    "sender": sender,
                    "is_system": is_system,
                    "body": body.strip("\r"),
                    "raw_line": raw_line,
                }
            )
        else:
            if raw_entries:
                clean_cont = cleaned.strip("\r")
                raw_entries[-1]["body"] = f"{raw_entries[-1]['body']}\n{clean_cont}"
                raw_entries[-1]["raw_line"] = f"{raw_entries[-1]['raw_line']}\n{raw_line}"
            elif raw_line.strip():
                exceptions.append(
                    {
                        "code": "PARSE_WARNING",
                        "severity": "WARNING",
                        "message_seq": None,
                        "filename": txt_path.name,
                        "detail": f"Orphan line {line_idx} before first timestamped message.",
                        "raw_line": raw_line,
                        "logged_utc": utc_now_iso(),
                    }
                )

    messages: list[dict[str, Any]] = []
    for seq_num, entry in enumerate(raw_entries, start=1):
        parsed_ts = _parse_whatsapp_timestamp(
            entry["date_part"], entry["time_part"], tz, prefer_mdy
        )
        if parsed_ts is None:
            fallback_utc = datetime(1970, 1, 1, tzinfo=timezone.utc)
            ts_local = fallback_utc.astimezone(tz).isoformat()
            ts_utc = "1970-01-01T00:00:00Z"
            exceptions.append(
                {
                    "code": "PARSE_WARNING",
                    "severity": "WARNING",
                    "message_seq": seq_num,
                    "filename": txt_path.name,
                    "detail": f"Unparseable timestamp '{entry['timestamp_raw']}' at message #{seq_num}.",
                    "raw_line": entry["raw_line"],
                    "logged_utc": utc_now_iso(),
                }
            )
        else:
            ts_local, ts_utc = parsed_ts

        body = entry["body"]
        attachment_name: str | None = None
        attachment_rel_path: str | None = None
        attachment_mime: str | None = None
        attachment_sha256: str | None = None
        attachment_missing = 0

        attach_match = IOS_ATTACH_RE.search(body) or ANDROID_ATTACH_RE.search(body)
        if attach_match:
            detected_name = Path(attach_match.group(1).strip()).name
            matched_file = by_name_lower.get(detected_name.lower())
            if matched_file is not None:
                attachment_name = matched_file["filename"]
                attachment_rel_path = matched_file["relative_path"]
                attachment_mime = matched_file["mime_type"]
                attachment_sha256 = matched_file["sha256"]
            else:
                attachment_name = detected_name
                attachment_missing = 1
                exceptions.append(
                    {
                        "code": "MISSING_MEDIA",
                        "severity": "WARNING",
                        "message_seq": seq_num,
                        "filename": detected_name,
                        "detail": f"Attachment '{detected_name}' referenced in message #{seq_num} was not found in archive.",
                        "raw_line": entry["raw_line"],
                        "logged_utc": utc_now_iso(),
                    }
                )
        elif OMITTED_MEDIA_RE.search(body):
            exceptions.append(
                {
                    "code": "PARSE_WARNING",
                    "severity": "WARNING",
                    "message_seq": seq_num,
                    "filename": txt_path.name,
                    "detail": f"Media was omitted by the WhatsApp exporter at message #{seq_num}.",
                    "raw_line": entry["raw_line"],
                    "logged_utc": utc_now_iso(),
                }
            )

        messages.append(
            {
                "seq_num": seq_num,
                "external_id": None,
                "source_platform": "whatsapp",
                "sender": entry["sender"],
                "is_custodian": 0,
                "is_system": entry["is_system"],
                "timestamp_raw": entry["timestamp_raw"],
                "timestamp_local": ts_local,
                "timestamp_utc": ts_utc,
                "body": body,
                "raw_line": entry["raw_line"],
                "attachment_name": attachment_name,
                "attachment_rel_path": attachment_rel_path,
                "attachment_mime": attachment_mime,
                "attachment_sha256": attachment_sha256,
                "attachment_missing": attachment_missing,
                "reply_to_seq": None,
            }
        )

    return messages, exceptions
