"""SQLite database initialization, safe auto-migration, WAL configuration, and FTS5 sync for Elnor."""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

BACKEND_DIR = Path(__file__).resolve().parent


def get_data_dir() -> Path:
    """Return the root data directory, honoring ELNOR_DATA_DIR if set."""
    override = os.environ.get("ELNOR_DATA_DIR")
    if override:
        return Path(override).resolve()
    return BACKEND_DIR / "data"


def get_db_path() -> Path:
    """Return the SQLite database file path."""
    return get_data_dir() / "elnor.db"


def get_cases_dir() -> Path:
    """Return the directory holding per-case extracted evidence."""
    return get_data_dir() / "cases"


def get_models_dir() -> Path:
    """Return the directory storing locally downloaded AI & embedding models."""
    override = os.environ.get("ELNOR_MODELS_DIR")
    if override:
        return Path(override).resolve()
    return get_data_dir() / "models"


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    matter_number TEXT NOT NULL DEFAULT '',
    examiner TEXT NOT NULL DEFAULT 'Forensic Examiner',
    background TEXT NOT NULL DEFAULT '',
    objective TEXT NOT NULL DEFAULT '',
    target_companies_json TEXT NOT NULL DEFAULT '[]',
    allegations_json TEXT NOT NULL DEFAULT '[]',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    created_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custodians (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    device_label TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evidence_sources (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    custodian_id TEXT REFERENCES custodians(id) ON DELETE SET NULL,
    label TEXT NOT NULL,
    source_platform TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    source_sha256 TEXT NOT NULL,
    source_size_bytes INTEGER NOT NULL,
    extracted_dir TEXT NOT NULL,
    ingested_utc TEXT NOT NULL,
    total_messages INTEGER DEFAULT 0,
    total_files INTEGER DEFAULT 0,
    total_exceptions INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    evidence_source_id TEXT NOT NULL REFERENCES evidence_sources(id) ON DELETE CASCADE,
    relative_path TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    ingested_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    evidence_source_id TEXT NOT NULL REFERENCES evidence_sources(id) ON DELETE CASCADE,
    seq_num INTEGER NOT NULL,
    external_id TEXT,
    source_platform TEXT NOT NULL,
    sender TEXT NOT NULL,
    is_custodian INTEGER DEFAULT 0,
    is_system INTEGER DEFAULT 0,
    timestamp_raw TEXT NOT NULL,
    timestamp_local TEXT NOT NULL,
    timestamp_utc TEXT NOT NULL,
    body TEXT NOT NULL,
    raw_line TEXT NOT NULL,
    attachment_name TEXT,
    attachment_rel_path TEXT,
    attachment_mime TEXT,
    attachment_sha256 TEXT,
    attachment_missing INTEGER DEFAULT 0,
    reply_to_seq INTEGER,
    transcript TEXT,
    detected_language TEXT,
    transcript_en TEXT,
    ocr_text TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS exceptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    evidence_source_id TEXT NOT NULL REFERENCES evidence_sources(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'WARNING',
    message_seq INTEGER,
    filename TEXT,
    detail TEXT NOT NULL,
    raw_line TEXT,
    logged_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_documents (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    mime_type TEXT,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    file_path TEXT NOT NULL,
    extracted_text TEXT NOT NULL DEFAULT '',
    ocr_status TEXT NOT NULL DEFAULT 'pending',
    ocr_error TEXT,
    uploaded_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coding_schemas (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    group_name TEXT NOT NULL,
    selection_mode TEXT NOT NULL DEFAULT 'multi',
    sort_order INTEGER NOT NULL DEFAULT 0,
    tags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    detail TEXT NOT NULL,
    timestamp_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    message_seq INTEGER NOT NULL,
    source_label TEXT NOT NULL DEFAULT '',
    allegation_id TEXT NOT NULL DEFAULT '',
    stance TEXT NOT NULL DEFAULT 'context',
    relevance TEXT NOT NULL DEFAULT 'medium',
    suggested_tag TEXT,
    rationale TEXT NOT NULL,
    suggested_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_summaries (
    case_id TEXT PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    summary_text TEXT NOT NULL,
    findings_count INTEGER NOT NULL DEFAULT 0,
    generated_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_embeddings (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector_blob BLOB NOT NULL,
    updated_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custodians_case ON custodians(case_id);
CREATE INDEX IF NOT EXISTS idx_sources_case ON evidence_sources(case_id);
CREATE INDEX IF NOT EXISTS idx_messages_case_utc ON messages(case_id, timestamp_utc, seq_num);
CREATE INDEX IF NOT EXISTS idx_messages_source_seq ON messages(evidence_source_id, seq_num);
CREATE INDEX IF NOT EXISTS idx_messages_case_sender ON messages(case_id, sender);
CREATE INDEX IF NOT EXISTS idx_files_case ON files(case_id);
CREATE INDEX IF NOT EXISTS idx_files_source ON files(evidence_source_id);
CREATE INDEX IF NOT EXISTS idx_exceptions_case ON exceptions(case_id);
CREATE INDEX IF NOT EXISTS idx_docs_case ON case_documents(case_id);
CREATE INDEX IF NOT EXISTS idx_coding_case ON coding_schemas(case_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_audit_case ON audit_log(case_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_findings_case ON ai_findings(case_id, id);
CREATE INDEX IF NOT EXISTS idx_embeddings_case ON message_embeddings(case_id, model_id);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    message_id UNINDEXED,
    case_id UNINDEXED,
    evidence_source_id UNINDEXED,
    sender,
    body,
    attachment_name,
    transcript,
    transcript_en,
    ocr_text,
    notes
);
"""


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r["name"]) for r in rows}


def _run_safe_migrations(conn: sqlite3.Connection) -> None:
    """Safely upgrade existing elnor.db schemas with new columns and FTS5 fields."""
    case_cols = _table_columns(conn, "cases")
    if "objective" not in case_cols:
        conn.execute("ALTER TABLE cases ADD COLUMN objective TEXT NOT NULL DEFAULT ''")
    if "target_companies_json" not in case_cols:
        conn.execute("ALTER TABLE cases ADD COLUMN target_companies_json TEXT NOT NULL DEFAULT '[]'")
    if "allegations_json" not in case_cols:
        conn.execute("ALTER TABLE cases ADD COLUMN allegations_json TEXT NOT NULL DEFAULT '[]'")

    ai_cols = _table_columns(conn, "ai_findings")
    if "allegation_id" not in ai_cols:
        conn.execute("ALTER TABLE ai_findings ADD COLUMN allegation_id TEXT NOT NULL DEFAULT ''")
    if "stance" not in ai_cols:
        conn.execute("ALTER TABLE ai_findings ADD COLUMN stance TEXT NOT NULL DEFAULT 'context'")
    if "suggested_note" not in ai_cols:
        conn.execute("ALTER TABLE ai_findings ADD COLUMN suggested_note TEXT NOT NULL DEFAULT ''")

    msg_cols = _table_columns(conn, "messages")
    if "detected_language" not in msg_cols:
        conn.execute("ALTER TABLE messages ADD COLUMN detected_language TEXT")
    if "transcript_en" not in msg_cols:
        conn.execute("ALTER TABLE messages ADD COLUMN transcript_en TEXT")
    if "ocr_text" not in msg_cols:
        conn.execute("ALTER TABLE messages ADD COLUMN ocr_text TEXT")

    fts_cols = _table_columns(conn, "messages_fts")
    if fts_cols and (
        "ocr_text" not in fts_cols or "transcript_en" not in fts_cols
    ):
        conn.execute("DROP TABLE IF EXISTS messages_fts")
        conn.execute(
            """
            CREATE VIRTUAL TABLE messages_fts USING fts5(
                message_id UNINDEXED,
                case_id UNINDEXED,
                evidence_source_id UNINDEXED,
                sender,
                body,
                attachment_name,
                transcript,
                transcript_en,
                ocr_text,
                notes
            )
            """
        )
        conn.execute(
            """
            INSERT INTO messages_fts(
                message_id, case_id, evidence_source_id, sender, body,
                attachment_name, transcript, transcript_en, ocr_text, notes
            )
            SELECT id, case_id, evidence_source_id, sender, body,
                   COALESCE(attachment_name, ''),
                   COALESCE(transcript, ''),
                   COALESCE(transcript_en, ''),
                   COALESCE(ocr_text, ''),
                   COALESCE(notes, '')
            FROM messages
            ORDER BY id ASC
            """
        )


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    """Open a configured SQLite connection with foreign keys and WAL enabled."""
    target = db_path or get_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def init_db(db_path: Path | None = None) -> None:
    """Create database tables, apply safe migrations, and ensure directories exist."""
    get_cases_dir().mkdir(parents=True, exist_ok=True)
    get_models_dir().mkdir(parents=True, exist_ok=True)
    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        _run_safe_migrations(conn)
        conn.commit()
    finally:
        conn.close()


@contextmanager
def db_session(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    """Provide a transactional SQLite connection context manager."""
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def sync_message_fts(conn: sqlite3.Connection, message_id: int) -> None:
    """Synchronize a single message row into the FTS5 search index."""
    conn.execute("DELETE FROM messages_fts WHERE message_id = ?", (message_id,))
    row = conn.execute(
        """
        SELECT id, case_id, evidence_source_id, sender, body,
               COALESCE(attachment_name, '') AS attachment_name,
               COALESCE(transcript, '') AS transcript,
               COALESCE(transcript_en, '') AS transcript_en,
               COALESCE(ocr_text, '') AS ocr_text,
               COALESCE(notes, '') AS notes
        FROM messages
        WHERE id = ?
        """,
        (message_id,),
    ).fetchone()
    if row is not None:
        conn.execute(
            """
            INSERT INTO messages_fts(
                message_id, case_id, evidence_source_id, sender, body,
                attachment_name, transcript, transcript_en, ocr_text, notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                row["id"],
                row["case_id"],
                row["evidence_source_id"],
                row["sender"],
                row["body"],
                row["attachment_name"],
                row["transcript"],
                row["transcript_en"],
                row["ocr_text"],
                row["notes"],
            ),
        )


def sync_source_fts(conn: sqlite3.Connection, evidence_source_id: str) -> None:
    """Rebuild FTS5 rows for all messages belonging to a single evidence source."""
    conn.execute("DELETE FROM messages_fts WHERE evidence_source_id = ?", (evidence_source_id,))
    conn.execute(
        """
        INSERT INTO messages_fts(
            message_id, case_id, evidence_source_id, sender, body,
            attachment_name, transcript, transcript_en, ocr_text, notes
        )
        SELECT id, case_id, evidence_source_id, sender, body,
               COALESCE(attachment_name, ''),
               COALESCE(transcript, ''),
               COALESCE(transcript_en, ''),
               COALESCE(ocr_text, ''),
               COALESCE(notes, '')
        FROM messages
        WHERE evidence_source_id = ?
        ORDER BY seq_num ASC
        """,
        (evidence_source_id,),
    )


def delete_source_fts(conn: sqlite3.Connection, evidence_source_id: str) -> None:
    """Remove all FTS5 rows for a deleted evidence source."""
    conn.execute("DELETE FROM messages_fts WHERE evidence_source_id = ?", (evidence_source_id,))


def delete_case_fts(conn: sqlite3.Connection, case_id: str) -> None:
    """Remove all FTS5 rows for a deleted case."""
    conn.execute("DELETE FROM messages_fts WHERE case_id = ?", (case_id,))


def log_audit_event(
    conn: sqlite3.Connection,
    case_id: str,
    action: str,
    target_type: str,
    target_id: str,
    detail: str,
) -> None:
    """Append an immutable reviewer audit entry for chain-of-custody traceability."""
    conn.execute(
        """
        INSERT INTO audit_log (case_id, action, target_type, target_id, detail, timestamp_utc)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            case_id,
            action,
            target_type,
            str(target_id),
            detail,
            datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        ),
    )
