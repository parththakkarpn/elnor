"""Pydantic request and response schemas for Elnor."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class CodingTagDef(BaseModel):
    id: str
    label: str
    color: str = "zinc"
    shortcut: str = ""


class CodingGroupSchema(BaseModel):
    id: str
    case_id: str
    group_name: str
    selection_mode: Literal["single", "multi"] = "multi"
    sort_order: int = 0
    tags: list[CodingTagDef] = Field(default_factory=list)


class CodingGroupInput(BaseModel):
    id: Optional[str] = None
    group_name: str
    selection_mode: Literal["single", "multi"] = "multi"
    sort_order: int = 0
    tags: list[CodingTagDef] = Field(default_factory=list)


class CodingSchemaUpdate(BaseModel):
    template_id: Optional[Literal["corporate_fraud", "litigation_privilege", "minimal"]] = None
    groups: Optional[list[CodingGroupInput]] = None


class CodingTemplateOut(BaseModel):
    id: str
    name: str
    description: str
    groups: list[CodingGroupInput]


class AuditLogRecord(BaseModel):
    id: int
    case_id: str
    action: str
    target_type: str
    target_id: str
    detail: str
    timestamp_utc: str


class CaseDocumentOut(BaseModel):
    id: str
    case_id: str
    filename: str
    mime_type: Optional[str] = None
    size_bytes: int
    sha256: str
    extracted_text: str = ""
    ocr_status: str = "pending"
    ocr_error: Optional[str] = None
    uploaded_utc: str


class CustodianCreate(BaseModel):
    name: str
    role: str = ""
    device_label: str = ""
    notes: str = ""


class CustodianOut(BaseModel):
    id: str
    case_id: str
    name: str
    role: str = ""
    device_label: str = ""
    notes: str = ""
    created_utc: str
    source_count: int = 0


class EvidenceSourceOut(BaseModel):
    id: str
    case_id: str
    custodian_id: Optional[str] = None
    custodian_name: Optional[str] = None
    label: str
    source_platform: str
    source_filename: str
    source_sha256: str
    source_size_bytes: int
    ingested_utc: str
    total_messages: int
    total_files: int
    total_exceptions: int


class AllegationItem(BaseModel):
    id: str
    text: str


class CaseCreate(BaseModel):
    name: str
    matter_number: str = ""
    examiner: str = "Forensic Examiner"
    background: str = ""
    objective: str = ""
    target_companies: list[str] = Field(default_factory=list)
    allegations: list[AllegationItem] = Field(default_factory=list)
    timezone: str = "Asia/Kolkata"
    coding_template: Literal["corporate_fraud", "litigation_privilege", "minimal"] = "minimal"
    custodians: list[CustodianCreate] = Field(default_factory=list)


class CaseUpdate(BaseModel):
    name: Optional[str] = None
    matter_number: Optional[str] = None
    examiner: Optional[str] = None
    background: Optional[str] = None
    objective: Optional[str] = None
    target_companies: Optional[list[str]] = None
    allegations: Optional[list[AllegationItem]] = None
    timezone: Optional[str] = None


class CaseSettingsUpdate(BaseModel):
    timezone: Optional[str] = None
    custodian_sender: Optional[str] = None
    source_id: Optional[str] = None


class CaseSummary(BaseModel):
    id: str
    name: str
    matter_number: str = ""
    examiner: str = "Forensic Examiner"
    background: str = ""
    objective: str = ""
    target_companies: list[str] = Field(default_factory=list)
    allegations: list[AllegationItem] = Field(default_factory=list)
    timezone: str
    created_utc: str
    total_messages: int = 0
    total_files: int = 0
    total_exceptions: int = 0
    total_custodians: int = 0
    total_sources: int = 0
    total_documents: int = 0
    date_range_start: Optional[str] = None
    date_range_end: Optional[str] = None
    media_count: int = 0
    audio_count: int = 0
    ocr_count: int = 0
    custodians: list[CustodianOut] = Field(default_factory=list)
    sources: list[EvidenceSourceOut] = Field(default_factory=list)
    coding_groups: list[CodingGroupSchema] = Field(default_factory=list)
    documents: list[CaseDocumentOut] = Field(default_factory=list)


class UploadSourcesResponse(BaseModel):
    case: CaseSummary
    sources: list[EvidenceSourceOut]


class MessageOut(BaseModel):
    id: int
    case_id: str
    evidence_source_id: str
    source_label: str
    custodian_id: Optional[str] = None
    custodian_name: Optional[str] = None
    seq_num: int
    external_id: Optional[str] = None
    source_platform: str
    sender: str
    is_custodian: bool
    is_system: bool
    timestamp_raw: str
    timestamp_local: str
    timestamp_utc: str
    body: str
    raw_line: str
    attachment_name: Optional[str] = None
    attachment_rel_path: Optional[str] = None
    attachment_mime: Optional[str] = None
    attachment_sha256: Optional[str] = None
    attachment_size_bytes: Optional[int] = None
    attachment_missing: bool = False
    reply_to_seq: Optional[int] = None
    transcript: Optional[str] = None
    detected_language: Optional[str] = None
    transcript_en: Optional[str] = None
    ocr_text: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    notes: str = ""
    has_exception: bool = False


class MessagesResponse(BaseModel):
    messages: list[MessageOut]
    participants: list[str]
    total: int
    custodians: list[CustodianOut] = Field(default_factory=list)
    sources: list[EvidenceSourceOut] = Field(default_factory=list)


class MessagePatch(BaseModel):
    tags: Optional[list[str]] = None
    notes: Optional[str] = None


class BulkTagRequest(BaseModel):
    message_ids: list[int]
    tag: str
    mode: Literal["add", "remove", "toggle"] = "add"


class BulkTagResponse(BaseModel):
    updated_count: int
    messages: list[MessageOut]


class FileRecord(BaseModel):
    id: int
    case_id: str
    evidence_source_id: str
    source_label: str = ""
    relative_path: str
    filename: str
    mime_type: Optional[str] = None
    size_bytes: int
    sha256: str
    ingested_utc: str


class ManifestResponse(BaseModel):
    case: CaseSummary
    sources: list[EvidenceSourceOut]
    files: list[FileRecord]


class ExceptionRecord(BaseModel):
    id: int
    case_id: str
    evidence_source_id: str
    source_label: str = ""
    code: str
    severity: str
    message_seq: Optional[int] = None
    filename: Optional[str] = None
    detail: str
    raw_line: Optional[str] = None
    logged_utc: str


class TranscribeRequest(BaseModel):
    model_size: Literal["small", "medium", "large-v3", "base"] = "medium"
    translate_to_english: bool = True


class TranscribeStatusResponse(BaseModel):
    status: Literal["idle", "downloading_model", "running", "completed", "cancelled", "error"] = "idle"
    model_size: str = "medium"
    translate_to_english: bool = True
    completed: int = 0
    total: int = 0
    percent: int = 0
    current_file: Optional[str] = None
    error: Optional[str] = None


class OcrStartRequest(BaseModel):
    lang_pack: Literal["auto", "hindi", "arabic", "cjk"] = "auto"
    deep_vision_ocr: bool = False


class OcrStatusResponse(BaseModel):
    status: Literal["idle", "running", "completed", "cancelled", "error"] = "idle"
    lang_pack: str = "auto"
    deep_vision_ocr: bool = False
    completed: int = 0
    total: int = 0
    percent: int = 0
    dedup_skipped: int = 0
    current_file: Optional[str] = None
    error: Optional[str] = None


class ReindexRequest(BaseModel):
    lang_pack: Literal["auto", "hindi", "arabic", "cjk"] = "auto"
    deep_vision_ocr: bool = False
    whisper_model: Literal["medium", "small", "large-v3", "base"] = "medium"
    translate_to_english: bool = True
    run_ocr: bool = True
    run_audio: bool = True
    run_embeddings: bool = True


class IndexingStatusResponse(BaseModel):
    case_id: str
    overall_status: Literal["idle", "indexing", "completed", "cancelled", "warning", "error"] = "idle"
    overall_percent: int = 0
    active_stage: str = "idle"
    stage_label: str = "Idle"
    eta_seconds: Optional[int] = None
    started_at: Optional[str] = None
    elapsed_seconds: float = 0.0
    cancelled: bool = False
    ocr: OcrStatusResponse
    audio: TranscribeStatusResponse
    embeddings_indexed: int = 0
    embeddings_total: int = 0
    embedding_model: str = "bge-small-en"
    notice: Optional[str] = None


class DocxBlock(BaseModel):
    type: Literal["heading", "paragraph", "table"]
    level: int = 1
    text: str = ""
    rows: list[list[str]] = Field(default_factory=list)


class XlsxSheetData(BaseModel):
    name: str
    total_rows: int = 0
    total_cols: int = 0
    truncated: bool = False
    rows: list[list[str]] = Field(default_factory=list)


class PreviewInfoResponse(BaseModel):
    kind: Literal["image", "pdf", "docx", "xlsx", "video", "audio", "text", "binary"]
    filename: str
    mime_type: str
    size_bytes: int
    sha256: str = ""
    page_count: int = 0
    docx_blocks: list[DocxBlock] = Field(default_factory=list)
    xlsx_sheets: list[XlsxSheetData] = Field(default_factory=list)
    text_preview: str = ""
    truncated: bool = False


class AiModelOption(BaseModel):
    id: str
    label: str
    size_label: str
    filename: str
    installed: bool = False
    file_size_bytes: int = 0


class AiFindingOut(BaseModel):
    id: int
    case_id: str
    message_id: int
    message_seq: int
    source_label: str
    sender: str = ""
    timestamp_local: str = ""
    body_preview: str = ""
    allegation_id: str = ""
    stance: str = "Contextual"
    relevance: Literal["high", "medium", "low"] | str = "medium"
    suggested_tag: Optional[str] = None
    rationale: str
    suggested_note: str = ""
    status: Literal["pending", "accepted", "dismissed"] | str = "pending"
    created_utc: str


class AiSummaryOut(BaseModel):
    case_id: str
    model_id: str
    summary_text: str
    findings_count: int
    generated_utc: str


class AiReviewStartRequest(BaseModel):
    triage_mode: Literal["smart", "exhaustive"] = "smart"
    model_id: str = "gemma-3-4b-it"


class AcceptFindingRequest(BaseModel):
    custom_note: Optional[str] = None


class AiStatusResponse(BaseModel):
    status: Literal["idle", "downloading", "running", "completed", "cancelled", "error"] = "idle"
    triage_mode: str = "smart"
    model_id: str = "gemma-3-4b-it"
    model_installed: bool = False
    downloaded_bytes: int = 0
    total_bytes: int = 0
    download_speed_bps: Optional[float] = None
    windows_completed: int = 0
    windows_total: int = 0
    findings_so_far: int = 0
    percent: int = 0
    eta_seconds: Optional[int] = None
    current_stage: Optional[str] = None
    error: Optional[str] = None
    available_models: list[AiModelOption] = Field(default_factory=list)
    summary: Optional[AiSummaryOut] = None
    findings: list[AiFindingOut] = Field(default_factory=list)


class PdfExportRequest(BaseModel):
    bates_prefix: str = "ELN01-"
    case_name: Optional[str] = None
    matter_number: Optional[str] = None
    examiner: Optional[str] = None
    include_notes: bool = True
    include_tags: bool = True
    include_ai_appendix: bool = False
    include_audit_log: bool = False
    only_tagged: bool = False
    context_window: int = 0
    source_id: Optional[str] = None
    message_ids: Optional[list[int]] = None


class RsmfExportRequest(BaseModel):
    only_tagged: bool = False
    context_window: int = 0
    source_id: Optional[str] = None
    message_ids: Optional[list[int]] = None


class ExcelExportRequest(BaseModel):
    format: Literal["xlsx", "csv"] = "xlsx"
    only_tagged: bool = False
    context_window: int = 0
    include_ai_appendix: bool = False
    include_audit_log: bool = False
    source_id: Optional[str] = None
    message_ids: Optional[list[int]] = None
    bates_prefix: str = "ELN01-"
