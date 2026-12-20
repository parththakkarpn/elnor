"""Shared query helpers, integrity verification, and context-window expansion for Elnor exporters."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from core.intake import IntakeError, build_case_summary, sha256_file
from db import get_cases_dir
from models import CaseSummary


def _verify_case_sources_sha256(case_summary: CaseSummary) -> None:
    """Re-verify preserved read-only source ZIP SHA-256 digests prior to exhibit export."""
    cases_dir = get_cases_dir()
    for src in case_summary.sources:
        preserved = (
            cases_dir
            / case_summary.id
            / "sources"
            / src.id
            / "source"
            / src.source_filename
        )
        if preserved.is_file():
            actual = sha256_file(preserved)
            if actual != src.source_sha256:
                raise IntakeError(
                    409,
                    f"Integrity verification failed: source archive '{src.source_filename}' SHA-256 "
                    f"does not match intake digest.",
                )


def fetch_export_bundle(
    conn: sqlite3.Connection,
    case_id: str,
    only_tagged: bool = False,
    context_window: int = 0,
    source_id: str | None = None,
    message_ids: list[int] | None = None,
) -> tuple[
    CaseSummary,
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    dict[str, Any] | None,
    list[dict[str, Any]],
]:
    """Load case summary, context-expanded messages, files, exceptions, AI findings, and audit log."""
    case_summary = build_case_summary(conn, case_id)
    _verify_case_sources_sha256(case_summary)

    clauses = ["m.case_id = ?"]
    params: list[Any] = [case_id]
    if source_id and source_id.strip():
        clauses.append("m.evidence_source_id = ?")
        params.append(source_id.strip())

    all_rows = conn.execute(
        f"""
        SELECT
            m.*,
            es.label AS source_label,
            es.extracted_dir AS extracted_dir,
            c.name AS custodian_name,
            f.size_bytes AS attachment_size_bytes
        FROM messages m
        INNER JOIN evidence_sources es ON es.id = m.evidence_source_id
        LEFT JOIN custodians c ON c.id = es.custodian_id
        LEFT JOIN files f
          ON f.evidence_source_id = m.evidence_source_id
         AND f.relative_path = m.attachment_rel_path
        WHERE {' AND '.join(clauses)}
        ORDER BY m.timestamp_utc ASC, es.ingested_utc ASC, m.seq_num ASC, m.id ASC
        """,
        params,
    ).fetchall()

    all_msgs: list[dict[str, Any]] = []
    for row in all_rows:
        item = dict(row)
        try:
            tags = json.loads(item.get("tags_json") or "[]")
            item["tags"] = [str(t) for t in tags] if isinstance(tags, list) else []
        except json.JSONDecodeError:
            item["tags"] = []
        item["is_context_message"] = False
        all_msgs.append(item)

    if message_ids or only_tagged:
        id_filter = set(message_ids) if message_ids else None
        primary_indices: list[int] = []
        for idx, m in enumerate(all_msgs):
            matches_ids = (id_filter is None) or (m["id"] in id_filter)
            matches_tag = (not only_tagged) or (len(m["tags"]) > 0)
            if matches_ids and matches_tag:
                primary_indices.append(idx)

        primary_set = set(primary_indices)
        win = max(0, min(int(context_window or 0), 25))
        if win > 0 and primary_indices:
            selected_set: set[int] = set()
            for idx in primary_indices:
                for offset in range(-win, win + 1):
                    nb = idx + offset
                    if 0 <= nb < len(all_msgs):
                        selected_set.add(nb)
            messages: list[dict[str, Any]] = []
            for idx in sorted(selected_set):
                m = dict(all_msgs[idx])
                m["is_context_message"] = idx not in primary_set
                messages.append(m)
        else:
            messages = [all_msgs[idx] for idx in primary_indices]
    else:
        messages = all_msgs

    file_clauses = ["f.case_id = ?"]
    file_params: list[Any] = [case_id]
    if source_id and source_id.strip():
        file_clauses.append("f.evidence_source_id = ?")
        file_params.append(source_id.strip())

    file_rows = conn.execute(
        f"""
        SELECT
            f.id, f.case_id, f.evidence_source_id, es.label AS source_label,
            f.relative_path, f.filename, f.mime_type, f.size_bytes, f.sha256, f.ingested_utc
        FROM files f
        INNER JOIN evidence_sources es ON es.id = f.evidence_source_id
        WHERE {' AND '.join(file_clauses)}
        ORDER BY es.ingested_utc ASC, f.relative_path ASC
        """,
        file_params,
    ).fetchall()
    files = [dict(r) for r in file_rows]

    exc_clauses = ["e.case_id = ?"]
    exc_params: list[Any] = [case_id]
    if source_id and source_id.strip():
        exc_clauses.append("e.evidence_source_id = ?")
        exc_params.append(source_id.strip())

    exc_rows = conn.execute(
        f"""
        SELECT
            e.id, e.case_id, e.evidence_source_id, es.label AS source_label,
            e.code, e.severity, e.message_seq, e.filename, e.detail, e.raw_line, e.logged_utc
        FROM exceptions e
        INNER JOIN evidence_sources es ON es.id = e.evidence_source_id
        WHERE {' AND '.join(exc_clauses)}
        ORDER BY es.ingested_utc ASC, COALESCE(e.message_seq, 999999999) ASC, e.id ASC
        """,
        exc_params,
    ).fetchall()
    exceptions = [dict(r) for r in exc_rows]

    ai_rows = conn.execute(
        """
        SELECT af.*, m.sender
        FROM ai_findings af
        INNER JOIN messages m ON m.id = af.message_id
        WHERE af.case_id = ?
        ORDER BY CASE af.relevance WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                 af.message_seq ASC
        """,
        (case_id,),
    ).fetchall()
    ai_findings = [dict(r) for r in ai_rows]

    sum_row = conn.execute(
        "SELECT * FROM ai_summaries WHERE case_id = ?", (case_id,)
    ).fetchone()
    ai_summary = dict(sum_row) if sum_row else None

    audit_rows = conn.execute(
        """
        SELECT id, case_id, action, target_type, target_id, detail, timestamp_utc
        FROM audit_log
        WHERE case_id = ?
        ORDER BY id ASC
        """,
        (case_id,),
    ).fetchall()
    audit_logs = [dict(r) for r in audit_rows]

    return case_summary, messages, files, exceptions, ai_findings, ai_summary, audit_logs
