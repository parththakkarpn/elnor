"""Elnor Relativity-style customizable coding templates, single/multi enforcement, and bulk tagging."""

from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any

from db import log_audit_event, sync_message_fts
from models import (
    CodingGroupInput,
    CodingGroupSchema,
    CodingSchemaUpdate,
    CodingTagDef,
    CodingTemplateOut,
)

CODING_TEMPLATES: dict[str, CodingTemplateOut] = {
    "corporate_fraud": CodingTemplateOut(
        id="corporate_fraud",
        name="Corporate Fraud",
        description="Single-select responsiveness + multi-select fraud issues & privilege",
        groups=[
            CodingGroupInput(
                group_name="Responsiveness",
                selection_mode="single",
                sort_order=0,
                tags=[
                    CodingTagDef(id="hot_key", label="Hot / Key", color="emerald", shortcut="H"),
                    CodingTagDef(id="responsive", label="Responsive", color="zinc", shortcut="E"),
                    CodingTagDef(id="not_responsive", label="Not Responsive", color="stone", shortcut="U"),
                ],
            ),
            CodingGroupInput(
                group_name="Issues",
                selection_mode="multi",
                sort_order=1,
                tags=[
                    CodingTagDef(id="invoice_splitting", label="Invoice Splitting", color="amber", shortcut="I"),
                    CodingTagDef(id="kickback", label="Kickback", color="rose", shortcut="K"),
                    CodingTagDef(id="undisclosed_vendor", label="Undisclosed Vendor", color="orange", shortcut="V"),
                    CodingTagDef(id="policy_breach", label="Policy Breach", color="blue", shortcut="B"),
                ],
            ),
            CodingGroupInput(
                group_name="Privilege",
                selection_mode="multi",
                sort_order=2,
                tags=[
                    CodingTagDef(id="privileged", label="Privileged", color="violet", shortcut="P"),
                    CodingTagDef(id="follow_up", label="Follow-Up", color="sky", shortcut="F"),
                ],
            ),
        ],
    ),
    "litigation_privilege": CodingTemplateOut(
        id="litigation_privilege",
        name="Litigation & Privilege",
        description="Single-select responsiveness, privilege claims, and confidentiality tiers",
        groups=[
            CodingGroupInput(
                group_name="Responsiveness",
                selection_mode="single",
                sort_order=0,
                tags=[
                    CodingTagDef(id="key_evidence", label="Key Evidence", color="emerald", shortcut="K"),
                    CodingTagDef(id="responsive", label="Responsive", color="zinc", shortcut="E"),
                    CodingTagDef(id="not_responsive", label="Not Responsive", color="stone", shortcut="U"),
                ],
            ),
            CodingGroupInput(
                group_name="Privilege",
                selection_mode="single",
                sort_order=1,
                tags=[
                    CodingTagDef(id="attorney_client", label="Attorney-Client", color="rose", shortcut="A"),
                    CodingTagDef(id="work_product", label="Work Product", color="amber", shortcut="W"),
                    CodingTagDef(id="not_privileged", label="Not Privileged", color="zinc", shortcut="O"),
                ],
            ),
            CodingGroupInput(
                group_name="Confidentiality",
                selection_mode="single",
                sort_order=2,
                tags=[
                    CodingTagDef(id="highly_confidential", label="Highly Confidential", color="violet", shortcut="H"),
                    CodingTagDef(id="confidential", label="Confidential", color="sky", shortcut="C"),
                    CodingTagDef(id="public", label="Public", color="stone", shortcut="L"),
                ],
            ),
        ],
    ),
    "minimal": CodingTemplateOut(
        id="minimal",
        name="Minimal Default",
        description="Fast 3-tag baseline (Key, Privileged, Follow-Up)",
        groups=[
            CodingGroupInput(
                group_name="Review Tags",
                selection_mode="multi",
                sort_order=0,
                tags=[
                    CodingTagDef(id="key", label="Key", color="emerald", shortcut="K"),
                    CodingTagDef(id="privileged", label="Privileged", color="rose", shortcut="P"),
                    CodingTagDef(id="follow_up", label="Follow-Up", color="amber", shortcut="F"),
                ],
            ),
        ],
    ),
}


def list_coding_templates() -> list[CodingTemplateOut]:
    return list(CODING_TEMPLATES.values())


def list_case_coding_schemas(conn: sqlite3.Connection, case_id: str) -> list[CodingGroupSchema]:
    rows = conn.execute(
        """
        SELECT id, case_id, group_name, selection_mode, sort_order, tags_json
        FROM coding_schemas
        WHERE case_id = ?
        ORDER BY sort_order ASC, rowid ASC
        """,
        (case_id,),
    ).fetchall()
    groups: list[CodingGroupSchema] = []
    for r in rows:
        try:
            raw_tags = json.loads(r["tags_json"] or "[]")
        except json.JSONDecodeError:
            raw_tags = []
        tags = [CodingTagDef(**t) for t in raw_tags if isinstance(t, dict) and t.get("label")]
        groups.append(
            CodingGroupSchema(
                id=r["id"],
                case_id=r["case_id"],
                group_name=r["group_name"],
                selection_mode="single" if r["selection_mode"] == "single" else "multi",
                sort_order=int(r["sort_order"]),
                tags=tags,
            )
        )
    return groups


def seed_coding_schema(
    conn: sqlite3.Connection,
    case_id: str,
    template_id: str = "minimal",
) -> list[CodingGroupSchema]:
    """Replace or initialize coding_schemas rows for a case from a template."""
    tpl = CODING_TEMPLATES.get(template_id, CODING_TEMPLATES["minimal"])
    conn.execute("DELETE FROM coding_schemas WHERE case_id = ?", (case_id,))
    for idx, grp in enumerate(tpl.groups):
        conn.execute(
            """
            INSERT INTO coding_schemas (id, case_id, group_name, selection_mode, sort_order, tags_json)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                case_id,
                grp.group_name,
                grp.selection_mode,
                idx,
                json.dumps([t.model_dump() for t in grp.tags]),
            ),
        )
    return list_case_coding_schemas(conn, case_id)


def update_case_coding_schema(
    conn: sqlite3.Connection,
    case_id: str,
    payload: CodingSchemaUpdate,
) -> list[CodingGroupSchema]:
    """Apply a preset template or custom coding group list and log to audit_log."""
    if payload.template_id:
        groups = seed_coding_schema(conn, case_id, payload.template_id)
        log_audit_event(
            conn,
            case_id,
            action="CODING_SCHEMA_UPDATED",
            target_type="coding_schema",
            target_id=case_id,
            detail=f"Applied coding template '{payload.template_id}' ({len(groups)} groups).",
        )
        return groups

    if payload.groups is not None:
        conn.execute("DELETE FROM coding_schemas WHERE case_id = ?", (case_id,))
        for idx, grp in enumerate(payload.groups):
            clean_name = grp.group_name.strip() or f"Group {idx + 1}"
            cleaned_tags: list[dict[str, Any]] = []
            seen_labels: set[str] = set()
            for t in grp.tags:
                lbl = t.label.strip()
                if not lbl or lbl.lower() in seen_labels:
                    continue
                seen_labels.add(lbl.lower())
                cleaned_tags.append(
                    {
                        "id": (t.id or str(uuid.uuid4())[:8]).strip(),
                        "label": lbl,
                        "color": (t.color or "zinc").strip(),
                        "shortcut": (t.shortcut or "").strip().upper()[:1],
                    }
                )
            conn.execute(
                """
                INSERT INTO coding_schemas (id, case_id, group_name, selection_mode, sort_order, tags_json)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    grp.id or str(uuid.uuid4()),
                    case_id,
                    clean_name,
                    "single" if grp.selection_mode == "single" else "multi",
                    idx,
                    json.dumps(cleaned_tags),
                ),
            )
        groups = list_case_coding_schemas(conn, case_id)
        log_audit_event(
            conn,
            case_id,
            action="CODING_SCHEMA_UPDATED",
            target_type="coding_schema",
            target_id=case_id,
            detail=f"Updated custom coding layout ({len(groups)} groups).",
        )
        return groups

    return list_case_coding_schemas(conn, case_id)


def apply_tag_respecting_schema(
    existing_tags: list[str],
    tag_label: str,
    mode: str,
    schemas: list[CodingGroupSchema],
) -> list[str]:
    """Add, remove, or toggle a tag while enforcing single-select group exclusivity."""
    clean_label = tag_label.strip()
    if not clean_label:
        return existing_tags

    # Find if tag belongs to a single-select group
    group_labels: set[str] = set()
    is_single = False
    for grp in schemas:
        labels = {t.label for t in grp.tags}
        if clean_label in labels:
            if grp.selection_mode == "single":
                is_single = True
                group_labels = labels
            break

    has_tag = clean_label in existing_tags
    should_add = (not has_tag) if mode == "toggle" else (mode == "add")

    if not should_add:
        return [t for t in existing_tags if t != clean_label]

    if is_single:
        filtered = [t for t in existing_tags if t not in group_labels]
        return [*filtered, clean_label]

    if has_tag:
        return existing_tags
    return [*existing_tags, clean_label]


def bulk_update_message_tags(
    conn: sqlite3.Connection,
    case_id: str,
    message_ids: list[int],
    tag: str,
    mode: str = "add",
) -> list[int]:
    """Apply a coding tag across multiple messages in a case and log bulk action."""
    if not message_ids:
        return []
    schemas = list_case_coding_schemas(conn, case_id)
    placeholders = ",".join("?" for _ in message_ids)
    rows = conn.execute(
        f"""
        SELECT id, seq_num, tags_json
        FROM messages
        WHERE case_id = ? AND id IN ({placeholders})
        ORDER BY seq_num ASC
        """,
        [case_id, *message_ids],
    ).fetchall()

    updated_ids: list[int] = []
    for r in rows:
        try:
            curr = json.loads(r["tags_json"] or "[]")
            curr = [str(t) for t in curr] if isinstance(curr, list) else []
        except json.JSONDecodeError:
            curr = []
        next_tags = apply_tag_respecting_schema(curr, tag, mode, schemas)
        if next_tags != curr:
            conn.execute(
                "UPDATE messages SET tags_json = ? WHERE id = ?",
                (json.dumps(next_tags), r["id"]),
            )
            sync_message_fts(conn, r["id"])
        updated_ids.append(r["id"])

    if updated_ids:
        log_audit_event(
            conn,
            case_id,
            action="BULK_TAG",
            target_type="message",
            target_id=",".join(str(x) for x in updated_ids[:20]),
            detail=f"Bulk {mode} tag '{tag}' across {len(updated_ids)} message(s).",
        )
    return updated_ids
