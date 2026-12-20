import { AnimatePresence, motion } from "framer-motion";
import {
  Database,
  FileArchive,
  FolderPlus,
  Loader2,
  Trash2,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  createCase,
  uploadCaseSources,
  type UploadProgressEvent,
} from "../api/client";
import type { CaseSummary } from "../types";
import { formatBytes, TIMEZONE_OPTIONS } from "../utils/format";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";
import { formatEta, formatSpeed } from "../utils/progress";
import { ProgressBar } from "./ProgressBar";

interface NewCaseModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (created: CaseSummary) => void;
  onLoadDemo?: () => void;
}

interface DraftCustodian {
  key: string;
  name: string;
  role: string;
  device_label: string;
}

interface QueuedZip {
  key: string;
  file: File;
  label: string;
  custodianKey: string;
}

export function NewCaseModal({
  open,
  onClose,
  onCreated,
  onLoadDemo,
}: NewCaseModalProps) {
  const [name, setName] = useState("");
  const [matterNumber, setMatterNumber] = useState("");
  const [examiner, setExaminer] = useState("Forensic Examiner");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [codingTemplate, setCodingTemplate] = useState<
    "minimal" | "corporate_fraud" | "litigation_privilege"
  >("corporate_fraud");
  const [objective, setObjective] = useState("");
  const [companiesRaw, setCompaniesRaw] = useState("");
  const [background, setBackground] = useState("");
  const [custodians, setCustodians] = useState<DraftCustodian[]>([
    { key: "c-1", name: "", role: "", device_label: "" },
  ]);
  const [queuedZips, setQueuedZips] = useState<QueuedZip[]>([]);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setMatterNumber("");
    setExaminer("Forensic Examiner");
    setTimezone("Asia/Kolkata");
    setCodingTemplate("corporate_fraud");
    setObjective("");
    setCompaniesRaw("");
    setBackground("");
    setCustodians([{ key: `c-${Date.now()}`, name: "", role: "", device_label: "" }]);
    setQueuedZips([]);
    setUploadProgress(null);
    setError(null);
  }, [open]);

  const addCustodianRow = () => {
    setCustodians((prev) => [
      ...prev,
      { key: `c-${Date.now()}-${prev.length}`, name: "", role: "", device_label: "" },
    ]);
  };

  const removeCustodianRow = (key: string) => {
    setCustodians((prev) => (prev.length > 1 ? prev.filter((c) => c.key !== key) : prev));
    setQueuedZips((prev) =>
      prev.map((q) => (q.custodianKey === key ? { ...q, custodianKey: "" } : q))
    );
  };

  const enqueueFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const validCustKey = custodians.find((c) => c.name.trim())?.key ?? "";
    const next: QueuedZip[] = Array.from(files).map((file, idx) => ({
      key: `z-${Date.now()}-${idx}`,
      file,
      label: file.name.replace(/\.zip$/i, "").replace(/[_-]+/g, " "),
      custodianKey: validCustKey,
    }));
    setQueuedZips((prev) => [...prev, ...next]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Case Name is required.");
      return;
    }

    setSubmitting(true);
    setUploadProgress(null);
    setError(null);
    try {
      const validCustodians = custodians
        .filter((c) => c.name.trim().length > 0)
        .map((c) => ({
          name: c.name.trim(),
          role: c.role.trim(),
          device_label: c.device_label.trim(),
        }));
      const targetCompanies = companiesRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      let created = await createCase({
        name: name.trim(),
        matter_number: matterNumber.trim(),
        examiner: examiner.trim() || "Forensic Examiner",
        objective: objective.trim(),
        target_companies: targetCompanies,
        background: background.trim(),
        timezone,
        coding_template: codingTemplate,
        custodians: validCustodians,
      });

      if (queuedZips.length > 0) {
        const keyToCustId = new Map<string, string>();
        const nonEmptyDrafts = custodians.filter((c) => c.name.trim().length > 0);
        nonEmptyDrafts.forEach((draft, idx) => {
          const match = created.custodians[idx];
          if (match) keyToCustId.set(draft.key, match.id);
        });

        const uploadPayload = queuedZips.map((q) => ({
          file: q.file,
          custodianId: keyToCustId.get(q.custodianKey) ?? null,
          label: q.label,
        }));
        const res = await uploadCaseSources(created.id, uploadPayload, (ev) =>
          setUploadProgress(ev)
        );
        created = res.case;
      }

      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create case.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MODAL_OVERLAY_TRANSITION}
          className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!submitting) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={MODAL_CARD_TRANSITION}
            className="w-full max-w-2xl max-h-[88vh] rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 flex items-center justify-center">
                  <FolderPlus className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                    New Forensic Case
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Configure matter metadata, coding preset, custodians, and initial chat ZIPs
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label="Close new case modal"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 disabled:opacity-40 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Form Body */}
            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
              <section className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  1. Matter Details &amp; Scope
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="new-case-name"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Case Name *
                    </label>
                    <input
                      id="new-case-name"
                      type="text"
                      required
                      disabled={submitting}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Project Orion — Vendor Kickback Inquiry"
                      className="w-full h-9 px-3 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-950/15 focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="new-case-matter"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Matter Number
                    </label>
                    <input
                      id="new-case-matter"
                      type="text"
                      disabled={submitting}
                      value={matterNumber}
                      onChange={(e) => setMatterNumber(e.target.value)}
                      placeholder="e.g. ELN-2026-0812"
                      className="w-full h-9 px-3 text-xs font-mono rounded-md border border-zinc-200 bg-white text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-950/15 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="new-case-examiner"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Examiner Name
                    </label>
                    <input
                      id="new-case-examiner"
                      type="text"
                      disabled={submitting}
                      value={examiner}
                      onChange={(e) => setExaminer(e.target.value)}
                      className="w-full h-9 px-3 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-950/15 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="new-case-timezone"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Display Timezone
                    </label>
                    <select
                      id="new-case-timezone"
                      disabled={submitting}
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="new-case-template"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Coding Panel Template
                    </label>
                    <select
                      id="new-case-template"
                      disabled={submitting}
                      value={codingTemplate}
                      onChange={(e) =>
                        setCodingTemplate(
                          e.target.value as
                            | "minimal"
                            | "corporate_fraud"
                            | "litigation_privilege"
                        )
                      }
                      className="w-full h-9 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      <option value="corporate_fraud">Corporate Fraud</option>
                      <option value="litigation_privilege">Litigation &amp; Privilege</option>
                      <option value="minimal">Minimal Default</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="new-case-companies"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Target Entities (Comma-Separated)
                    </label>
                    <input
                      id="new-case-companies"
                      type="text"
                      disabled={submitting}
                      value={companiesRaw}
                      onChange={(e) => setCompaniesRaw(e.target.value)}
                      placeholder="e.g. Apex Logistics Pvt Ltd, Meridian Infra"
                      className="w-full h-9 px-3 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="new-case-objective"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Case Objective
                  </label>
                  <input
                    id="new-case-objective"
                    type="text"
                    disabled={submitting}
                    value={objective}
                    onChange={(e) => setObjective(e.target.value)}
                    placeholder="e.g. Verify invoice splitting below ₹5,00,000 CFO threshold"
                    className="w-full h-9 px-3 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="new-case-background"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Case Background &amp; Investigation Brief
                  </label>
                  <textarea
                    id="new-case-background"
                    rows={2}
                    disabled={submitting}
                    value={background}
                    onChange={(e) => setBackground(e.target.value)}
                    placeholder="Summarize allegations, date windows, and evidentiary scope…"
                    className="w-full rounded-md border border-zinc-200 bg-white p-2.5 text-xs text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-950/15 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </section>

              {/* Custodians */}
              <section className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    2. Custodians
                  </h3>
                  <button
                    type="button"
                    disabled={submitting}
                    aria-label="+ Add Custodian"
                    onClick={addCustodianRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Add Custodian</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {custodians.map((cust, index) => (
                    <div
                      key={cust.key}
                      className="grid grid-cols-12 gap-2 items-center rounded-lg border border-zinc-200 bg-zinc-50/70 p-2 dark:border-zinc-800 dark:bg-zinc-950"
                    >
                      <input
                        aria-label={`Custodian ${index + 1} name`}
                        type="text"
                        disabled={submitting}
                        value={cust.name}
                        onChange={(e) =>
                          setCustodians((prev) =>
                            prev.map((c) =>
                              c.key === cust.key ? { ...c, name: e.target.value } : c
                            )
                          )
                        }
                        placeholder="Custodian Name (e.g. Vikram Rao)"
                        className="col-span-5 h-8 px-2.5 text-xs rounded border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                      <input
                        aria-label={`Custodian ${index + 1} role`}
                        type="text"
                        disabled={submitting}
                        value={cust.role}
                        onChange={(e) =>
                          setCustodians((prev) =>
                            prev.map((c) =>
                              c.key === cust.key ? { ...c, role: e.target.value } : c
                            )
                          )
                        }
                        placeholder="Role (e.g. Procurement Head)"
                        className="col-span-4 h-8 px-2.5 text-xs rounded border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                      <input
                        aria-label={`Custodian ${index + 1} device`}
                        type="text"
                        disabled={submitting}
                        value={cust.device_label}
                        onChange={(e) =>
                          setCustodians((prev) =>
                            prev.map((c) =>
                              c.key === cust.key ? { ...c, device_label: e.target.value } : c
                            )
                          )
                        }
                        placeholder="Device"
                        className="col-span-2 h-8 px-2 text-xs rounded border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                      <button
                        type="button"
                        onClick={() => removeCustodianRow(cust.key)}
                        disabled={custodians.length === 1 || submitting}
                        aria-label={`Remove custodian ${index + 1}`}
                        className="col-span-1 h-8 flex items-center justify-center rounded text-zinc-400 hover:text-zinc-900 disabled:opacity-30 dark:hover:text-zinc-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              {/* Initial Chat Uploads */}
              <section className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  3. Initial Chat Uploads (Optional)
                </h3>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!submitting) setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    if (!submitting) enqueueFiles(e.dataTransfer.files);
                  }}
                  onClick={() => {
                    if (!submitting) fileInputRef.current?.click();
                  }}
                  className={`cursor-pointer rounded-lg border border-dashed px-4 py-4 text-center transition-colors duration-150 ${
                    dragging
                      ? "border-zinc-950 bg-zinc-100 dark:border-white dark:bg-zinc-800"
                      : "border-zinc-300 hover:border-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:border-zinc-500 dark:hover:bg-zinc-800/40"
                  }`}
                >
                  <input
                    aria-label="Queue WhatsApp or Telegram ZIP archives"
                    ref={fileInputRef}
                    type="file"
                    multiple
                    disabled={submitting}
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(e) => {
                      enqueueFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <Upload className="w-4 h-4 mx-auto text-zinc-400 mb-1" />
                  <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    Drop WhatsApp / Telegram ZIP exports, or click to select
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Assign each archive to a custodian below
                  </p>
                </div>

                {queuedZips.length > 0 && (
                  <div className="space-y-2">
                    {queuedZips.map((q) => (
                      <div
                        key={q.key}
                        className="grid grid-cols-12 gap-2 items-center rounded-lg border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <div className="col-span-4 flex items-center gap-2 min-w-0">
                          <FileArchive className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[11px] font-mono truncate text-zinc-900 dark:text-zinc-100">
                              {q.file.name}
                            </p>
                            <p className="text-[10px] font-mono text-zinc-400">
                              {formatBytes(q.file.size)}
                            </p>
                          </div>
                        </div>
                        <input
                          type="text"
                          disabled={submitting}
                          value={q.label}
                          onChange={(e) =>
                            setQueuedZips((prev) =>
                              prev.map((item) =>
                                item.key === q.key ? { ...item, label: e.target.value } : item
                              )
                            )
                          }
                          placeholder="Chat label"
                          className="col-span-4 h-8 px-2 text-xs rounded border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                        <select
                          disabled={submitting}
                          value={q.custodianKey}
                          onChange={(e) =>
                            setQueuedZips((prev) =>
                              prev.map((item) =>
                                item.key === q.key
                                  ? { ...item, custodianKey: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="col-span-3 h-8 px-2 text-xs rounded border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        >
                          <option value="">Unassigned</option>
                          {custodians
                            .filter((c) => c.name.trim())
                            .map((c) => (
                              <option key={c.key} value={c.key}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            setQueuedZips((prev) => prev.filter((item) => item.key !== q.key))
                          }
                          className="col-span-1 h-8 flex items-center justify-center text-zinc-400 hover:text-zinc-900 disabled:opacity-30 dark:hover:text-zinc-100"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Upload & SHA-256 Ingestion Progress */}
              {submitting && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 space-y-2 dark:border-zinc-800 dark:bg-zinc-950">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {uploadProgress && !uploadProgress.processingPhase
                          ? `Uploading archive… ${uploadProgress.percent}%`
                          : "Verifying SHA-256 & parsing messages…"}
                      </span>
                    </span>
                    {uploadProgress && !uploadProgress.processingPhase && uploadProgress.total > 0 && (
                      <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                        {formatBytes(uploadProgress.loaded)} / {formatBytes(uploadProgress.total)}
                        {uploadProgress.speedBps ? ` · ${formatSpeed(uploadProgress.speedBps)}` : ""}
                        {uploadProgress.etaSeconds != null
                          ? ` · ${formatEta(uploadProgress.etaSeconds)}`
                          : ""}
                      </span>
                    )}
                  </div>
                  <ProgressBar
                    value={uploadProgress ? uploadProgress.percent : 15}
                    active
                    heightClass="h-1.5"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                  {error}
                </div>
              )}

              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                <div>
                  {onLoadDemo && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        onClose();
                        onLoadDemo();
                      }}
                      className="h-9 px-3 rounded-md text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
                    >
                      <Database className="w-3.5 h-3.5" />
                      <span>Load Demo Case</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onClose}
                    className="h-9 px-3.5 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-9 px-4 rounded-md text-xs font-semibold bg-zinc-950 hover:bg-zinc-800 text-white disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 inline-flex items-center gap-1.5 shadow-sm"
                  >
                    {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {submitting
                        ? "Ingesting…"
                        : queuedZips.length > 0
                          ? `Create Case & Ingest (${queuedZips.length})`
                          : "Create Case"}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
