import type {
  AiFinding,
  AiStatusResponse,
  AllegationItem,
  AuditLogRecord,
  CaseCreatePayload,
  CaseDocument,
  CaseSummary,
  CodingGroupInput,
  CodingGroupSchema,
  CodingTemplate,
  Custodian,
  ExcelExportPayload,
  ExceptionRecord,
  FilterState,
  IndexingStatusResponse,
  ManifestResponse,
  MessageItem,
  MessagesResponse,
  OcrLangPack,
  OcrStatus,
  PdfExportPayload,
  PreviewInfo,
  ReindexPayload,
  RsmfExportPayload,
  TranscribeStatus,
} from "../types";

export interface UploadProgressEvent {
  loaded: number;
  total: number;
  percent: number;
  speedBps: number | null;
  etaSeconds: number | null;
  processingPhase: boolean;
}

export function getApiBase(): string {
  return window.elnorDesktop?.apiBase ?? import.meta.env.VITE_API_BASE ?? "/api";
}

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const token = window.elnorDesktop?.apiToken;
  if (token) {
    headers["X-Elnor-Token"] = token;
  }
  return headers;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const mergedHeaders = getAuthHeaders(
    (init?.headers as Record<string, string> | undefined) ?? undefined
  );
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: mergedHeaders,
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data && typeof data.detail === "string") {
        detail = data.detail;
      }
    } catch {
      // Ignore JSON parse failure
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

function postFormWithProgress<T>(
  path: string,
  form: FormData,
  onProgress?: (ev: UploadProgressEvent) => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${getApiBase()}${path}`, true);
    const token = window.elnorDesktop?.apiToken;
    if (token) {
      xhr.setRequestHeader("X-Elnor-Token", token);
    }

    let lastTime = performance.now();
    let lastLoaded = 0;
    let emaBps: number | null = null;

    xhr.upload.onprogress = (ev) => {
      if (!onProgress || !ev.lengthComputable || ev.total <= 0) return;
      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      const db = ev.loaded - lastLoaded;
      if (dt >= 0.2 && db > 0) {
        const inst = db / dt;
        emaBps = emaBps === null ? inst : 0.25 * inst + 0.75 * emaBps;
        lastTime = now;
        lastLoaded = ev.loaded;
      }
      const pct = Math.max(3, Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      const etaSeconds =
        emaBps && emaBps > 512 && ev.total > ev.loaded
          ? Math.max(1, Math.round((ev.total - ev.loaded) / emaBps))
          : null;
      onProgress({
        loaded: ev.loaded,
        total: ev.total,
        percent: pct,
        speedBps: emaBps,
        etaSeconds,
        processingPhase: ev.loaded >= ev.total,
      });
    };

    xhr.upload.onloadend = () => {
      onProgress?.({
        loaded: 1,
        total: 1,
        percent: 100,
        speedBps: emaBps,
        etaSeconds: null,
        processingPhase: true,
      });
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new Error("Unexpected server response format."));
        }
      } else {
        let detail = `Upload failed (${xhr.status})`;
        try {
          const err = JSON.parse(xhr.responseText);
          if (err && typeof err.detail === "string") detail = err.detail;
        } catch {
          // Ignore parse error
        }
        reject(new Error(detail));
      }
    };

    xhr.onerror = () => reject(new Error("Network error while transferring archive."));
    xhr.send(form);
  });
}

function appendAuthTokenParam(url: string): string {
  const token = window.elnorDesktop?.apiToken;
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

export function getMediaUrl(sourceId: string, relPathOrName: string): string {
  const encoded = relPathOrName
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return appendAuthTokenParam(
    `${getApiBase()}/sources/${encodeURIComponent(sourceId)}/media/${encoded}`
  );
}

export function getSourcePreviewPageUrl(
  sourceId: string,
  relPathOrName: string,
  page: number
): string {
  const encoded = relPathOrName
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return appendAuthTokenParam(
    `${getApiBase()}/sources/${encodeURIComponent(sourceId)}/preview/${encoded}?page=${page}`
  );
}

export async function getSourcePreviewInfo(
  sourceId: string,
  relPathOrName: string
): Promise<PreviewInfo> {
  const encoded = relPathOrName
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return requestJson<PreviewInfo>(
    `/sources/${encodeURIComponent(sourceId)}/preview-info/${encoded}`
  );
}

export async function getCaseDocumentPreviewInfo(
  caseId: string,
  docId: string
): Promise<PreviewInfo> {
  return requestJson<PreviewInfo>(
    `/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(docId)}/preview-info`
  );
}

export function getCaseDocumentPreviewPageUrl(
  caseId: string,
  docId: string,
  page: number
): string {
  return appendAuthTokenParam(
    `${getApiBase()}/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(
      docId
    )}/preview?page=${page}`
  );
}

export function getCaseDocumentDownloadUrl(caseId: string, docId: string): string {
  return appendAuthTokenParam(
    `${getApiBase()}/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(
      docId
    )}/download`
  );
}

export async function listCases(): Promise<CaseSummary[]> {
  return requestJson<CaseSummary[]>("/cases");
}

export async function fetchCodingTemplates(): Promise<CodingTemplate[]> {
  return requestJson<CodingTemplate[]>("/coding-templates");
}

export async function createCase(payload: CaseCreatePayload): Promise<CaseSummary> {
  return requestJson<CaseSummary>("/cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function updateCase(
  caseId: string,
  payload: Partial<{
    name: string;
    matter_number: string;
    examiner: string;
    background: string;
    objective: string;
    target_companies: string[];
    allegations: AllegationItem[];
    timezone: string;
  }>
): Promise<CaseSummary> {
  return requestJson<CaseSummary>(`/cases/${encodeURIComponent(caseId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function patchCodingSchema(
  caseId: string,
  payload: {
    template_id?: "corporate_fraud" | "litigation_privilege" | "minimal";
    groups?: CodingGroupInput[];
  }
): Promise<CodingGroupSchema[]> {
  return requestJson<CodingGroupSchema[]>(
    `/cases/${encodeURIComponent(caseId)}/coding-schema`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
}

export async function getCaseAuditLog(caseId: string): Promise<AuditLogRecord[]> {
  return requestJson<AuditLogRecord[]>(
    `/cases/${encodeURIComponent(caseId)}/audit-log`
  );
}

export async function loadDemoCase(): Promise<CaseSummary> {
  return requestJson<CaseSummary>("/cases/demo", { method: "POST" });
}

export async function deleteCase(caseId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/cases/${encodeURIComponent(caseId)}`, {
    method: "DELETE",
  });
}

export async function addCustodian(
  caseId: string,
  payload: { name: string; role: string; device_label: string }
): Promise<Custodian> {
  return requestJson<Custodian>(`/cases/${encodeURIComponent(caseId)}/custodians`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteCustodian(caseId: string, custodianId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(
    `/cases/${encodeURIComponent(caseId)}/custodians/${encodeURIComponent(custodianId)}`,
    { method: "DELETE" }
  );
}

export async function uploadCaseDocument(
  caseId: string,
  file: File,
  onProgress?: (ev: UploadProgressEvent) => void
): Promise<CaseDocument> {
  const form = new FormData();
  form.append("file", file);
  return postFormWithProgress<CaseDocument>(
    `/cases/${encodeURIComponent(caseId)}/documents`,
    form,
    onProgress
  );
}

export async function deleteCaseDocument(
  caseId: string,
  docId: string
): Promise<CaseSummary> {
  return requestJson<CaseSummary>(
    `/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(docId)}`,
    { method: "DELETE" }
  );
}

export async function uploadCaseSources(
  caseId: string,
  items: { file: File; custodianId?: string | null; label?: string }[],
  onProgress?: (ev: UploadProgressEvent) => void
): Promise<{ case: CaseSummary }> {
  const form = new FormData();
  const custodianIds: (string | null)[] = [];
  const labels: (string | null)[] = [];
  for (const item of items) {
    form.append("files", item.file);
    custodianIds.push(item.custodianId ?? null);
    labels.push(item.label?.trim() ? item.label.trim() : null);
  }
  form.append("custodian_ids_json", JSON.stringify(custodianIds));
  form.append("labels_json", JSON.stringify(labels));

  return postFormWithProgress<{ case: CaseSummary }>(
    `/cases/${encodeURIComponent(caseId)}/sources/upload`,
    form,
    onProgress
  );
}

export async function deleteCaseSource(
  caseId: string,
  sourceId: string
): Promise<CaseSummary> {
  return requestJson<CaseSummary>(
    `/cases/${encodeURIComponent(caseId)}/sources/${encodeURIComponent(sourceId)}`,
    { method: "DELETE" }
  );
}

export async function updateCaseSettings(
  caseId: string,
  settings: { timezone?: string; custodian_sender?: string; source_id?: string }
): Promise<CaseSummary> {
  return requestJson<CaseSummary>(`/cases/${encodeURIComponent(caseId)}/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export async function getCaseMessages(
  caseId: string,
  filters: FilterState
): Promise<MessagesResponse> {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.sourceId) params.set("source_id", filters.sourceId);
  if (filters.custodianId) params.set("custodian_id", filters.custodianId);
  if (filters.sender) params.set("sender", filters.sender);
  if (filters.dateFrom) params.set("date_from", filters.dateFrom);
  if (filters.dateTo) params.set("date_to", filters.dateTo);
  if (filters.mediaOnly) params.set("media_only", "true");
  if (filters.tag) params.set("tag", filters.tag);
  if (filters.hasException) params.set("has_exception", "true");

  const qs = params.toString();
  const suffix = qs ? `?${qs}` : "";
  return requestJson<MessagesResponse>(
    `/cases/${encodeURIComponent(caseId)}/messages${suffix}`
  );
}

export async function getMessageContextWindow(
  caseId: string,
  messageId: number,
  windowSize = 2
): Promise<MessageItem[]> {
  return requestJson<MessageItem[]>(
    `/cases/${encodeURIComponent(caseId)}/messages/${messageId}/context?window=${windowSize}`
  );
}

export async function patchMessage(
  messageId: number,
  patch: { tags?: string[]; notes?: string }
): Promise<MessageItem> {
  return requestJson<MessageItem>(`/messages/${messageId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function bulkTagMessages(
  caseId: string,
  messageIds: number[],
  tag: string,
  mode: "add" | "remove" | "toggle" = "add"
): Promise<{ updated_count: number; messages: MessageItem[] }> {
  return requestJson<{ updated_count: number; messages: MessageItem[] }>(
    `/cases/${encodeURIComponent(caseId)}/messages/bulk-tag`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_ids: messageIds, tag, mode }),
    }
  );
}

export async function getCaseManifest(caseId: string): Promise<ManifestResponse> {
  return requestJson<ManifestResponse>(
    `/cases/${encodeURIComponent(caseId)}/manifest`
  );
}

export async function getCaseExceptions(
  caseId: string,
  sourceId?: string
): Promise<ExceptionRecord[]> {
  const suffix = sourceId ? `?source_id=${encodeURIComponent(sourceId)}` : "";
  return requestJson<ExceptionRecord[]>(
    `/cases/${encodeURIComponent(caseId)}/exceptions${suffix}`
  );
}

export async function getIndexingStatus(caseId: string): Promise<IndexingStatusResponse> {
  return requestJson<IndexingStatusResponse>(
    `/cases/${encodeURIComponent(caseId)}/indexing/status`
  );
}

export async function cancelCaseIndexing(caseId: string): Promise<IndexingStatusResponse> {
  return requestJson<IndexingStatusResponse>(
    `/cases/${encodeURIComponent(caseId)}/indexing/cancel`,
    { method: "POST" }
  );
}

export async function reindexCaseMedia(
  caseId: string,
  payload: ReindexPayload
): Promise<IndexingStatusResponse> {
  return requestJson<IndexingStatusResponse>(
    `/cases/${encodeURIComponent(caseId)}/indexing/reindex`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
}

export async function startOcr(
  caseId: string,
  langPack: OcrLangPack = "auto",
  deepVisionOcr = false
): Promise<OcrStatus> {
  return requestJson<OcrStatus>(`/cases/${encodeURIComponent(caseId)}/ocr`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lang_pack: langPack, deep_vision_ocr: deepVisionOcr }),
  });
}

export async function getOcrStatus(caseId: string): Promise<OcrStatus> {
  return requestJson<OcrStatus>(`/cases/${encodeURIComponent(caseId)}/ocr/status`);
}

export async function startTranscription(
  caseId: string,
  modelSize: "medium" | "small" | "large-v3" | "base" = "medium",
  translateToEnglish = true
): Promise<TranscribeStatus> {
  return requestJson<TranscribeStatus>(
    `/cases/${encodeURIComponent(caseId)}/transcribe`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model_size: modelSize,
        translate_to_english: translateToEnglish,
      }),
    }
  );
}

export async function getTranscriptionStatus(caseId: string): Promise<TranscribeStatus> {
  return requestJson<TranscribeStatus>(
    `/cases/${encodeURIComponent(caseId)}/transcribe/status`
  );
}

export async function getAiStatus(caseId: string): Promise<AiStatusResponse> {
  return requestJson<AiStatusResponse>(`/cases/${encodeURIComponent(caseId)}/ai/status`);
}

export async function startAiReview(
  caseId: string,
  payload: {
    triage_mode: "smart" | "exhaustive";
    model_id: string;
  }
): Promise<AiStatusResponse> {
  return requestJson<AiStatusResponse>(`/cases/${encodeURIComponent(caseId)}/ai/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function cancelAiReview(caseId: string): Promise<AiStatusResponse> {
  return requestJson<AiStatusResponse>(`/cases/${encodeURIComponent(caseId)}/ai/cancel`, {
    method: "POST",
  });
}

export async function acceptAiFinding(
  caseId: string,
  findingId: number,
  customNote?: string
): Promise<AiFinding> {
  return requestJson<AiFinding>(
    `/cases/${encodeURIComponent(caseId)}/ai/findings/${findingId}/accept`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(customNote !== undefined ? { custom_note: customNote } : {}),
    }
  );
}

export async function dismissAiFinding(
  caseId: string,
  findingId: number
): Promise<AiFinding> {
  return requestJson<AiFinding>(
    `/cases/${encodeURIComponent(caseId)}/ai/findings/${findingId}/dismiss`,
    { method: "POST" }
  );
}

async function downloadExportFile(
  path: string,
  payload: unknown,
  fallbackFilename: string,
  onStage?: (stage: "preparing" | "rendering" | "saving") => void
): Promise<string> {
  onStage?.("preparing");
  const res = await fetch(`${getApiBase()}${path}`, {
    method: "POST",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  onStage?.("rendering");
  if (!res.ok) {
    let detail = `Export failed (${res.status})`;
    try {
      const errData = await res.json();
      if (errData && typeof errData.detail === "string") detail = errData.detail;
    } catch {
      // Ignore parse failures
    }
    throw new Error(detail);
  }

  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
  const filename = match?.[1] ? decodeURIComponent(match[1]) : fallbackFilename;

  const blob = await res.blob();
  onStage?.("saving");
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return filename;
}

export async function exportPdf(
  caseId: string,
  payload: PdfExportPayload,
  onStage?: (stage: "preparing" | "rendering" | "saving") => void
): Promise<string> {
  return downloadExportFile(
    `/cases/${encodeURIComponent(caseId)}/export/pdf`,
    payload,
    "elnor_exhibit.pdf",
    onStage
  );
}

export async function exportRsmf(
  caseId: string,
  payload: RsmfExportPayload,
  onStage?: (stage: "preparing" | "rendering" | "saving") => void
): Promise<string> {
  return downloadExportFile(
    `/cases/${encodeURIComponent(caseId)}/export/rsmf`,
    payload,
    "elnor_evidence.rsmf",
    onStage
  );
}

export async function exportExcelOrCsv(
  caseId: string,
  payload: ExcelExportPayload,
  onStage?: (stage: "preparing" | "rendering" | "saving") => void
): Promise<string> {
  const ext = payload.format === "csv" ? "csv" : "xlsx";
  return downloadExportFile(
    `/cases/${encodeURIComponent(caseId)}/export/excel`,
    payload,
    `elnor_export.${ext}`,
    onStage
  );
}
