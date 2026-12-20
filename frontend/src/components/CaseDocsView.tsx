import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  History,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  addCustodian,
  getCaseAuditLog,
  updateCase,
  uploadCaseDocument,
  uploadCaseSources,
  type UploadProgressEvent,
} from "../api/client";
import type {
  AllegationItem,
  AuditLogRecord,
  CaseDocument,
  CaseSummary,
  Custodian,
  EvidenceSource,
} from "../types";
import { formatBytes, TIMEZONE_OPTIONS } from "../utils/format";
import { formatEta, formatSpeed } from "../utils/progress";
import { ProgressBar } from "./ProgressBar";

interface CaseDocsViewProps {
  activeCase: CaseSummary;
  onCaseUpdated: (updated: CaseSummary) => void;
  onRefreshCase: () => Promise<void>;
  onOpenCodingModal: () => void;
  onOpenDocPreview: (doc: CaseDocument) => void;
  onRequestDeleteDoc: (doc: CaseDocument) => void;
  onRequestDeleteCustodian: (custodian: Custodian) => void;
  onRequestDeleteSource: (source: EvidenceSource) => void;
}

export function CaseDocsView({
  activeCase,
  onCaseUpdated,
  onRefreshCase,
  onOpenCodingModal,
  onOpenDocPreview,
  onRequestDeleteDoc,
  onRequestDeleteCustodian,
  onRequestDeleteSource,
}: CaseDocsViewProps) {
  const [name, setName] = useState(activeCase.name);
  const [matterNumber, setMatterNumber] = useState(activeCase.matter_number);
  const [examiner, setExaminer] = useState(activeCase.examiner);
  const [timezone, setTimezone] = useState(activeCase.timezone);
  const [objective, setObjective] = useState(activeCase.objective || "");
  const [background, setBackground] = useState(activeCase.background || "");
  const [companies, setCompanies] = useState<string[]>(activeCase.target_companies || []);
  const [companyDraft, setCompanyDraft] = useState("");
  const [allegations, setAllegations] = useState<AllegationItem[]>(
    activeCase.allegations || []
  );

  const [savingBrief, setSavingBrief] = useState(false);
  const [briefSaved, setBriefSaved] = useState(false);

  const [custName, setCustName] = useState("");
  const [custRole, setCustRole] = useState("");
  const [custDevice, setCustDevice] = useState("");
  const [addingCustodian, setAddingCustodian] = useState(false);

  const [uploadCustodianId, setUploadCustodianId] = useState<string>("");
  const [uploadLabel, setUploadLabel] = useState("");
  const [uploadingZips, setUploadingZips] = useState(false);
  const [zipProgress, setZipProgress] = useState<UploadProgressEvent | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docProgress, setDocProgress] = useState<UploadProgressEvent | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const docInputRef = useRef<HTMLInputElement>(null);

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(activeCase.name);
    setMatterNumber(activeCase.matter_number);
    setExaminer(activeCase.examiner);
    setTimezone(activeCase.timezone);
    setObjective(activeCase.objective || "");
    setBackground(activeCase.background || "");
    setCompanies(activeCase.target_companies || []);
    setAllegations(activeCase.allegations || []);
    setUploadCustodianId(activeCase.custodians[0]?.id ?? "");
    setError(null);
  }, [
    activeCase.id,
    activeCase.created_utc,
    activeCase.name,
    activeCase.matter_number,
    activeCase.examiner,
    activeCase.timezone,
    activeCase.background,
    activeCase.objective,
  ]);

  const loadAudit = async () => {
    setLoadingAudit(true);
    try {
      const logs = await getCaseAuditLog(activeCase.id);
      setAuditLogs(logs);
    } catch {
      /* ignore */
    } finally {
      setLoadingAudit(false);
    }
  };

  useEffect(() => {
    loadAudit();
  }, [activeCase.id]);

  useEffect(() => {
    const hasPendingDoc = activeCase.documents.some(
      (d) => d.ocr_status === "pending" || d.ocr_status === "running"
    );
    if (!hasPendingDoc) return;
    const t = window.setInterval(() => {
      onRefreshCase();
    }, 900);
    return () => window.clearInterval(t);
  }, [activeCase.documents, onRefreshCase]);

  const handleSaveBrief = async () => {
    setSavingBrief(true);
    setError(null);
    setBriefSaved(false);
    try {
      const cleanAllegations = allegations
        .filter((a) => a.text.trim().length > 0)
        .map((a, idx) => ({ id: a.id.trim() || `A${idx + 1}`, text: a.text.trim() }));
      const updated = await updateCase(activeCase.id, {
        name: name.trim() || activeCase.name,
        matter_number: matterNumber.trim(),
        examiner: examiner.trim() || "Forensic Examiner",
        timezone,
        objective: objective.trim(),
        background: background.trim(),
        target_companies: companies,
        allegations: cleanAllegations,
      });
      onCaseUpdated(updated);
      setBriefSaved(true);
      window.setTimeout(() => setBriefSaved(false), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save case brief.");
    } finally {
      setSavingBrief(false);
    }
  };

  const handleAddCompany = () => {
    const clean = companyDraft.trim();
    if (!clean) return;
    if (!companies.includes(clean)) {
      setCompanies((prev) => [...prev, clean]);
    }
    setCompanyDraft("");
  };

  const handleAddAllegation = () => {
    setAllegations((prev) => [
      ...prev,
      { id: `A${prev.length + 1}`, text: "" },
    ]);
  };

  const handleAddCustodian = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custName.trim()) return;
    setAddingCustodian(true);
    setError(null);
    try {
      await addCustodian(activeCase.id, {
        name: custName.trim(),
        role: custRole.trim(),
        device_label: custDevice.trim(),
      });
      setCustName("");
      setCustRole("");
      setCustDevice("");
      await onRefreshCase();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add custodian.");
    } finally {
      setAddingCustodian(false);
    }
  };

  const handleUploadZips = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingZips(true);
    setZipProgress(null);
    setError(null);
    try {
      const items = Array.from(files).map((file, idx) => ({
        file,
        custodianId: uploadCustodianId || null,
        label:
          files.length === 1 && uploadLabel.trim()
            ? uploadLabel.trim()
            : file.name.replace(/\.zip$/i, "").replace(/[_-]+/g, " ") || `Export ${idx + 1}`,
      }));
      const res = await uploadCaseSources(activeCase.id, items, (ev) =>
        setZipProgress(ev)
      );
      setUploadLabel("");
      onCaseUpdated(res.case);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to ingest ZIP archive.");
    } finally {
      setUploadingZips(false);
      setZipProgress(null);
      if (zipInputRef.current) zipInputRef.current.value = "";
    }
  };

  const handleUploadDocument = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingDoc(true);
    setDocProgress(null);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        await uploadCaseDocument(activeCase.id, file, (ev) => setDocProgress(ev));
      }
      await onRefreshCase();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload reference document.");
    } finally {
      setUploadingDoc(false);
      setDocProgress(null);
      if (docInputRef.current) docInputRef.current.value = "";
    }
  };

  return (
    <main className="flex-1 min-w-0 bg-white dark:bg-zinc-950 overflow-y-auto px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 pb-12">
        {/* Top Action Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
          <div>
            <h1 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              Case Brief, Custodians &amp; Reference Documents
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Investigation scope, numbered allegations, chat sources, reference files, and chain audit log
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenCodingModal}
              className="h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 inline-flex items-center gap-1.5"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Customize Coding ({activeCase.coding_groups.length})
            </button>
            <button
              type="button"
              onClick={handleSaveBrief}
              disabled={savingBrief}
              className="h-8 px-3.5 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1.5"
            >
              {savingBrief ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : briefSaved ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {briefSaved ? "Saved Brief" : "Save Case Brief"}
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
            {error}
          </div>
        )}

        {/* Section 1: Matter Metadata + Objective + Entities + Allegations */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-[#111113]">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Matter Metadata &amp; Investigation Brief
            </h2>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                  Case Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                  Matter Number
                </label>
                <input
                  type="text"
                  value={matterNumber}
                  onChange={(e) => setMatterNumber(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs font-mono rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                  Examiner
                </label>
                <input
                  type="text"
                  value={examiner}
                  onChange={(e) => setExaminer(e.target.value)}
                  className="w-full h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                  Display Timezone
                </label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full h-8 px-2 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                Case Objective
              </label>
              <textarea
                rows={3}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Core investigative question or scope…"
                className="w-full px-2.5 py-2 text-xs leading-relaxed rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                Investigation Background (Printed on PDF Exhibit Cover)
              </label>
              <textarea
                rows={4}
                value={background}
                onChange={(e) => setBackground(e.target.value)}
                className="w-full px-2.5 py-2 text-xs leading-relaxed rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-4 dark:border-zinc-800 dark:bg-[#111113]">
            <div className="space-y-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Target Companies &amp; Entities
              </h2>
              <div className="flex flex-wrap gap-1.5 min-h-[28px]">
                {companies.length === 0 ? (
                  <span className="text-[11px] text-zinc-400">No entities listed</span>
                ) : (
                  companies.map((comp) => (
                    <span
                      key={comp}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border border-zinc-200 bg-white text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <span>{comp}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCompanies((prev) => prev.filter((c) => c !== comp))
                        }
                        aria-label={`Remove entity ${comp}`}
                        className="text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={companyDraft}
                  onChange={(e) => setCompanyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCompany();
                    }
                  }}
                  placeholder="Add company, vendor, or entity…"
                  className="flex-1 h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={handleAddCompany}
                  className="h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Numbered Allegations (A1..An)
                </h2>
                <button
                  type="button"
                  onClick={handleAddAllegation}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
                >
                  <Plus className="w-3 h-3" />
                  Add Allegation
                </button>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                {allegations.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    Add allegation hypotheses (e.g. A1, A2) for structured review and export attribution.
                  </p>
                ) : (
                  allegations.map((alg, idx) => (
                    <div key={`${alg.id}-${idx}`} className="flex items-start gap-2">
                      <input
                        type="text"
                        value={alg.id}
                        onChange={(e) =>
                          setAllegations((prev) =>
                            prev.map((a, i) =>
                              i === idx ? { ...a, id: e.target.value } : a
                            )
                          )
                        }
                        className="w-12 h-8 px-2 text-xs font-mono font-semibold text-center rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                      <textarea
                        rows={2}
                        value={alg.text}
                        onChange={(e) =>
                          setAllegations((prev) =>
                            prev.map((a, i) =>
                              i === idx ? { ...a, text: e.target.value } : a
                            )
                          )
                        }
                        placeholder="Describe specific allegation…"
                        className="flex-1 px-2.5 py-1.5 text-xs leading-snug rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 resize-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setAllegations((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1.5 rounded text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Reference Case Documents */}
        <section className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-[#111113]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                Reference Case Documents ({activeCase.documents.length})
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                Corporate policies, vendor lists, audit briefs, and contracts — auto-indexed and previewable in-app
              </p>
            </div>
            <div>
              <input
                ref={docInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp"
                onChange={(e) => handleUploadDocument(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => docInputRef.current?.click()}
                disabled={uploadingDoc}
                className="h-8 px-3 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1.5"
              >
                {uploadingDoc ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Upload Reference Doc
              </button>
            </div>
          </div>

          {uploadingDoc && docProgress && (
            <div className="rounded-lg border border-zinc-200 bg-white p-2.5 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex justify-between text-[11px]">
                <span className="font-medium text-zinc-900 dark:text-zinc-100">
                  {docProgress.processingPhase
                    ? "Verifying SHA-256 & indexing text…"
                    : `Uploading document… ${docProgress.percent}%`}
                </span>
                {!docProgress.processingPhase && docProgress.total > 0 && (
                  <span className="font-mono text-zinc-500 tabular-nums">
                    {formatEta(docProgress.etaSeconds)}
                  </span>
                )}
              </div>
              <ProgressBar value={docProgress.percent} active />
            </div>
          )}

          {activeCase.documents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-300 bg-white py-5 text-center text-xs text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950">
              No reference documents uploaded yet. Upload a procurement policy, approved vendor list, or SOP.
            </div>
          ) : (
            <div className="space-y-2">
              {activeCase.documents.map((doc) => {
                const expanded = expandedDocId === doc.id;
                return (
                  <div
                    key={doc.id}
                    className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 overflow-hidden"
                  >
                    <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenDocPreview(doc)}
                        className="flex items-center gap-2 text-left min-w-0 flex-1 group"
                      >
                        <FileText className="w-4 h-4 text-zinc-500 group-hover:text-zinc-950 dark:group-hover:text-zinc-100 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-zinc-950 dark:text-zinc-100 truncate group-hover:underline">
                            {doc.filename}
                          </div>
                          <div className="text-[10px] font-mono text-zinc-400 truncate">
                            {formatBytes(doc.size_bytes)} · SHA-256: {doc.sha256.slice(0, 12)}…
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenDocPreview(doc)}
                          className="h-6 px-2 rounded text-[10px] font-medium border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedDocId(expanded ? null : doc.id)}
                          aria-label={`Toggle text preview for ${doc.filename}`}
                          className="p-1 text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                            doc.ocr_status === "completed"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : doc.ocr_status === "error"
                                ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                : "border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                          }`}
                        >
                          {doc.ocr_status === "completed"
                            ? "Indexed"
                            : doc.ocr_status === "running"
                              ? "Extracting…"
                              : doc.ocr_status}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteDoc(doc)}
                          aria-label={`Delete document ${doc.filename}`}
                          className="p-1 text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {expanded && (
                      <div className="px-3 py-2.5 border-t border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60">
                        <pre className="text-[11px] font-mono whitespace-pre-wrap text-zinc-700 dark:text-zinc-300 max-h-44 overflow-y-auto">
                          {doc.extracted_text || doc.ocr_error || "(Pending extraction…)"}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 3: Custodians & Chat Sources */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-[#111113]">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              Custodians ({activeCase.custodians.length})
            </h2>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {activeCase.custodians.map((c) => (
                <div
                  key={c.id}
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 flex items-center justify-between gap-2 dark:border-zinc-800 dark:bg-zinc-950"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-zinc-950 dark:text-zinc-100 truncate">
                      {c.name}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {[c.role, c.device_label].filter(Boolean).join(" · ") || "Custodian"}{" "}
                      · {c.source_count} sources
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove custodian ${c.name}`}
                    onClick={() => onRequestDeleteCustodian(c)}
                    className="p-1 text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddCustodian}
              className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800"
            >
              <input
                type="text"
                placeholder="Name"
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <input
                type="text"
                placeholder="Role / Device"
                value={custRole}
                onChange={(e) => setCustRole(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <button
                type="submit"
                disabled={addingCustodian || !custName.trim()}
                className="h-8 px-3 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-45 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-[#111113]">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              Chat Sources ({activeCase.sources.length})
            </h2>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {activeCase.sources.map((src) => (
                <div
                  key={src.id}
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 flex items-center justify-between gap-2 dark:border-zinc-800 dark:bg-zinc-950"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-zinc-950 dark:text-zinc-100 truncate">
                      {src.label}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-400 truncate">
                      {src.source_platform} · {src.custodian_name || "Unassigned"} ·{" "}
                      {src.total_messages} msgs · {src.source_sha256.slice(0, 10)}…
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove chat source ${src.label}`}
                    onClick={() => onRequestDeleteSource(src)}
                    className="p-1 text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {uploadingZips && zipProgress && (
              <div className="rounded-lg border border-zinc-200 bg-white p-2.5 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex justify-between text-[11px]">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    {zipProgress.processingPhase
                      ? "Verifying SHA-256 & parsing messages…"
                      : `Uploading archive… ${zipProgress.percent}%`}
                  </span>
                  {!zipProgress.processingPhase && zipProgress.total > 0 && (
                    <span className="font-mono text-zinc-500 tabular-nums">
                      {formatBytes(zipProgress.loaded)} / {formatBytes(zipProgress.total)}
                      {zipProgress.speedBps ? ` · ${formatSpeed(zipProgress.speedBps)}` : ""}
                    </span>
                  )}
                </div>
                <ProgressBar value={zipProgress.percent} active />
              </div>
            )}

            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2">
              <select
                value={uploadCustodianId}
                onChange={(e) => setUploadCustodianId(e.target.value)}
                className="h-8 px-2 text-xs rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value="">Unassigned custodian</option>
                {activeCase.custodians.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Label (optional)"
                value={uploadLabel}
                onChange={(e) => setUploadLabel(e.target.value)}
                className="flex-1 min-w-[120px] h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                multiple
                onChange={(e) => handleUploadZips(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => zipInputRef.current?.click()}
                disabled={uploadingZips}
                className="h-8 px-3 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-45 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1"
              >
                {uploadingZips ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Add ZIP(s)
              </button>
            </div>
          </div>
        </section>

        {/* Section 4: Immutable Audit Log */}
        <section className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-[#111113]">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              Immutable Reviewer Audit Log ({auditLogs.length})
            </h2>
            <button
              type="button"
              onClick={loadAudit}
              disabled={loadingAudit}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              <RefreshCw className={`w-3 h-3 ${loadingAudit ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-zinc-400">
              No coding, schema, AI review, or export actions recorded yet.
            </p>
          ) : (
            <div className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 overflow-hidden max-h-60 overflow-y-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="sticky top-0 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-[10px] uppercase text-zinc-500">
                  <tr>
                    <th className="py-2 px-3">UTC Timestamp</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Target</th>
                    <th className="py-2 px-3">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-1.5 px-3 font-mono text-zinc-500 whitespace-nowrap">
                        {log.timestamp_utc.replace("T", " ").slice(0, 19)}
                      </td>
                      <td className="py-1.5 px-3 font-mono font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-zinc-500 whitespace-nowrap">
                        {log.target_type}
                      </td>
                      <td className="py-1.5 px-3 text-zinc-700 dark:text-zinc-300">
                        {log.detail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
