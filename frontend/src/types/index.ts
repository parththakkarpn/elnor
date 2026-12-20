export type CodingTag = string;

export interface CodingTagDef {
  id: string;
  label: string;
  color: string;
  shortcut: string;
}

export interface CodingGroupSchema {
  id: string;
  case_id: string;
  group_name: string;
  selection_mode: "single" | "multi";
  sort_order: number;
  tags: CodingTagDef[];
}

export interface CodingGroupInput {
  id?: string | null;
  group_name: string;
  selection_mode: "single" | "multi";
  sort_order: number;
  tags: CodingTagDef[];
}

export interface CodingTemplate {
  id: string;
  name: string;
  description: string;
  groups: CodingGroupInput[];
}

export interface AuditLogRecord {
  id: number;
  case_id: string;
  action: string;
  target_type: string;
  target_id: string;
  detail: string;
  timestamp_utc: string;
}

export interface CaseDocument {
  id: string;
  case_id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number;
  sha256: string;
  extracted_text: string;
  ocr_status: "pending" | "running" | "completed" | "error" | string;
  ocr_error: string | null;
  uploaded_utc: string;
}

export interface AllegationItem {
  id: string;
  text: string;
}

export interface Custodian {
  id: string;
  case_id: string;
  name: string;
  role: string;
  device_label: string;
  notes: string;
  created_utc: string;
  source_count: number;
}

export interface EvidenceSource {
  id: string;
  case_id: string;
  custodian_id: string | null;
  custodian_name: string | null;
  label: string;
  source_platform: "whatsapp" | "telegram" | string;
  source_filename: string;
  source_sha256: string;
  source_size_bytes: number;
  ingested_utc: string;
  total_messages: number;
  total_files: number;
  total_exceptions: number;
}

export interface CaseSummary {
  id: string;
  name: string;
  matter_number: string;
  examiner: string;
  background: string;
  objective: string;
  target_companies: string[];
  allegations: AllegationItem[];
  timezone: string;
  created_utc: string;
  total_messages: number;
  total_files: number;
  total_exceptions: number;
  total_custodians: number;
  total_sources: number;
  total_documents: number;
  date_range_start: string | null;
  date_range_end: string | null;
  media_count: number;
  audio_count: number;
  ocr_count: number;
  custodians: Custodian[];
  sources: EvidenceSource[];
  coding_groups: CodingGroupSchema[];
  documents: CaseDocument[];
}

export interface CaseCreatePayload {
  name: string;
  matter_number: string;
  examiner: string;
  background: string;
  objective?: string;
  target_companies?: string[];
  allegations?: AllegationItem[];
  timezone: string;
  coding_template?: "corporate_fraud" | "litigation_privilege" | "minimal";
  custodians: { name: string; role: string; device_label: string }[];
}

export interface MessageItem {
  id: number;
  case_id: string;
  evidence_source_id: string;
  source_label: string;
  custodian_id: string | null;
  custodian_name: string | null;
  seq_num: number;
  external_id: string | null;
  source_platform: string;
  sender: string;
  is_custodian: boolean;
  is_system: boolean;
  timestamp_raw: string;
  timestamp_local: string;
  timestamp_utc: string;
  body: string;
  raw_line: string;
  attachment_name: string | null;
  attachment_rel_path: string | null;
  attachment_mime: string | null;
  attachment_sha256: string | null;
  attachment_size_bytes: number | null;
  attachment_missing: boolean;
  reply_to_seq: number | null;
  transcript: string | null;
  detected_language: string | null;
  transcript_en: string | null;
  ocr_text: string | null;
  tags: string[];
  notes: string;
  has_exception: boolean;
}

export interface MessagesResponse {
  messages: MessageItem[];
  participants: string[];
  total: number;
  custodians: Custodian[];
  sources: EvidenceSource[];
}

export interface FileRecord {
  id: number;
  case_id: string;
  evidence_source_id: string;
  source_label: string;
  relative_path: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number;
  sha256: string;
  ingested_utc: string;
}

export interface ManifestResponse {
  case: CaseSummary;
  sources: EvidenceSource[];
  files: FileRecord[];
}

export interface ExceptionRecord {
  id: number;
  case_id: string;
  evidence_source_id: string;
  source_label: string;
  code: string;
  severity: "WARNING" | "ERROR" | string;
  message_seq: number | null;
  filename: string | null;
  detail: string;
  raw_line: string | null;
  logged_utc: string;
}

export interface TranscribeStatus {
  status: "idle" | "downloading_model" | "running" | "completed" | "cancelled" | "error";
  model_size: string;
  translate_to_english: boolean;
  completed: number;
  total: number;
  percent: number;
  current_file: string | null;
  error: string | null;
}

export type OcrLangPack = "auto" | "hindi" | "arabic" | "cjk";

export interface OcrStatus {
  status: "idle" | "running" | "completed" | "cancelled" | "error";
  lang_pack: OcrLangPack | string;
  deep_vision_ocr: boolean;
  completed: number;
  total: number;
  percent: number;
  dedup_skipped: number;
  current_file: string | null;
  error: string | null;
}

export interface IndexingStatusResponse {
  case_id: string;
  overall_status: "idle" | "indexing" | "completed" | "cancelled" | "warning" | "error";
  overall_percent: number;
  active_stage: string;
  stage_label: string;
  eta_seconds: number | null;
  started_at: string | null;
  elapsed_seconds: number;
  cancelled: boolean;
  ocr: OcrStatus;
  audio: TranscribeStatus;
  embeddings_indexed: number;
  embeddings_total: number;
  embedding_model: string;
  notice: string | null;
}

export interface ReindexPayload {
  lang_pack: OcrLangPack;
  deep_vision_ocr: boolean;
  whisper_model: "medium" | "small" | "large-v3" | "base";
  translate_to_english: boolean;
  run_ocr?: boolean;
  run_audio?: boolean;
  run_embeddings?: boolean;
}

export type PreviewKind =
  | "image"
  | "pdf"
  | "docx"
  | "xlsx"
  | "video"
  | "audio"
  | "text"
  | "binary";

export interface DocxBlock {
  type: "heading" | "paragraph" | "table";
  level: number;
  text: string;
  rows: string[][];
}

export interface XlsxSheetData {
  name: string;
  total_rows: number;
  total_cols: number;
  truncated: boolean;
  rows: string[][];
}

export interface PreviewInfo {
  kind: PreviewKind;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  page_count: number;
  docx_blocks: DocxBlock[];
  xlsx_sheets: XlsxSheetData[];
  text_preview: string;
  truncated: boolean;
}

export interface PreviewTarget {
  mode: "message" | "document";
  caseId: string;
  sourceId?: string;
  relPath?: string;
  docId?: string;
  filename: string;
  sha256?: string | null;
  sizeBytes?: number | null;
  mimeType?: string | null;
  ocrText?: string | null;
  transcript?: string | null;
  transcriptEn?: string | null;
  detectedLanguage?: string | null;
}

export interface AiModelOption {
  id: string;
  label: string;
  size_label: string;
  filename: string;
  installed: boolean;
  file_size_bytes: number;
}

export interface AiFinding {
  id: number;
  case_id: string;
  message_id: number;
  message_seq: number;
  source_label: string;
  sender: string;
  timestamp_local: string;
  body_preview: string;
  allegation_id: string;
  stance: "Supports" | "Contradicts" | "Contextual" | string;
  relevance: "high" | "medium" | "low" | string;
  suggested_tag: string | null;
  rationale: string;
  suggested_note: string;
  status: "pending" | "accepted" | "dismissed" | string;
  created_utc: string;
}

export interface AiSummary {
  case_id: string;
  model_id: string;
  summary_text: string;
  findings_count: number;
  generated_utc: string;
}

export interface AiStatusResponse {
  status: "idle" | "downloading" | "running" | "completed" | "cancelled" | "error";
  triage_mode: "smart" | "exhaustive" | string;
  model_id: string;
  model_installed: boolean;
  downloaded_bytes: number;
  total_bytes: number;
  download_speed_bps: number | null;
  windows_completed: number;
  windows_total: number;
  findings_so_far: number;
  percent: number;
  eta_seconds: number | null;
  current_stage: string | null;
  error: string | null;
  available_models: AiModelOption[];
  summary: AiSummary | null;
  findings: AiFinding[];
}

export interface FilterState {
  q: string;
  sourceId: string;
  custodianId: string;
  sender: string;
  dateFrom: string;
  dateTo: string;
  mediaOnly: boolean;
  tag: string;
  hasException: boolean;
}

export interface SavedSearch {
  id: string;
  caseId: string;
  name: string;
  filters: FilterState;
  createdAt: string;
}

export interface PdfExportPayload {
  bates_prefix: string;
  case_name: string;
  matter_number: string;
  examiner: string;
  include_notes: boolean;
  include_tags: boolean;
  include_ai_appendix: boolean;
  include_audit_log: boolean;
  only_tagged: boolean;
  context_window: number;
  source_id?: string;
  message_ids?: number[];
}

export interface RsmfExportPayload {
  only_tagged: boolean;
  context_window: number;
  source_id?: string;
  message_ids?: number[];
}

export interface ExcelExportPayload {
  format: "xlsx" | "csv";
  only_tagged: boolean;
  context_window: number;
  include_ai_appendix: boolean;
  include_audit_log: boolean;
  source_id?: string;
  message_ids?: number[];
  bates_prefix: string;
}
