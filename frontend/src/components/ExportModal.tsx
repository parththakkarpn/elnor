import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Loader2,
  PackageCheck,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { exportExcelOrCsv, exportPdf, exportRsmf } from "../api/client";
import type { CaseSummary } from "../types";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";
import type { DesktopDownloadInfo } from "../vite-env";
import { ProgressBar } from "./ProgressBar";

interface ExportModalProps {
  open: boolean;
  activeCase: CaseSummary | null;
  activeSourceId: string;
  visibleMessageIds: number[];
  checkedMessageIds: number[];
  hasActiveFilters: boolean;
  lastSavedDownload: DesktopDownloadInfo | null;
  onClose: () => void;
}

type ExportTab = "pdf" | "rsmf" | "excel";
const CONTEXT_OPTIONS = [0, 3, 5, 10];

export function ExportModal({
  open,
  activeCase,
  activeSourceId,
  visibleMessageIds,
  checkedMessageIds,
  hasActiveFilters,
  lastSavedDownload,
  onClose,
}: ExportModalProps) {
  const [tab, setTab] = useState<ExportTab>("pdf");
  const [batesPrefix, setBatesPrefix] = useState("ELN01-");
  const [caseName, setCaseName] = useState("");
  const [matterNumber, setMatterNumber] = useState("");
  const [examiner, setExaminer] = useState("Forensic Examiner");
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeTags, setIncludeTags] = useState(true);
  const [includeAiAppendix, setIncludeAiAppendix] = useState(false);
  const [includeAuditLog, setIncludeAuditLog] = useState(false);
  const [onlyTagged, setOnlyTagged] = useState(false);
  const [onlyFiltered, setOnlyFiltered] = useState(false);
  const [onlyChecked, setOnlyChecked] = useState(false);
  const [contextWindow, setContextWindow] = useState<number>(0);
  const [excelFormat, setExcelFormat] = useState<"xlsx" | "csv">("xlsx");

  const [exporting, setExporting] = useState(false);
  const [exportStage, setExportStage] = useState<
    "idle" | "preparing" | "rendering" | "saving" | "done"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !activeCase) return;
    setCaseName(activeCase.name);
    setMatterNumber(activeCase.matter_number);
    setExaminer(activeCase.examiner || "Forensic Examiner");
    setError(null);
    setDownloadedFile(null);
    setExportStage("idle");
    setOnlyFiltered(false);
    setOnlyChecked(checkedMessageIds.length > 0);
  }, [open, activeCase?.id, checkedMessageIds.length]);

  const scopedIds = onlyChecked
    ? checkedMessageIds
    : onlyFiltered
      ? visibleMessageIds
      : undefined;
  const scopedSource =
    !onlyChecked && !onlyFiltered && activeSourceId ? activeSourceId : undefined;

  const handleExport = async () => {
    if (!activeCase) return;
    setExporting(true);
    setExportStage("preparing");
    setError(null);
    setDownloadedFile(null);
    try {
      let filename = "";
      if (tab === "pdf") {
        filename = await exportPdf(
          activeCase.id,
          {
            bates_prefix: batesPrefix.trim() || "ELN01-",
            case_name: caseName.trim() || activeCase.name,
            matter_number: matterNumber.trim(),
            examiner: examiner.trim() || activeCase.examiner || "Forensic Examiner",
            include_notes: includeNotes,
            include_tags: includeTags,
            include_ai_appendix: includeAiAppendix,
            include_audit_log: includeAuditLog,
            only_tagged: onlyTagged,
            context_window: contextWindow,
            source_id: scopedSource,
            message_ids: scopedIds,
          },
          setExportStage
        );
      } else if (tab === "rsmf") {
        filename = await exportRsmf(
          activeCase.id,
          {
            only_tagged: onlyTagged,
            context_window: contextWindow,
            source_id: scopedSource,
            message_ids: scopedIds,
          },
          setExportStage
        );
      } else {
        filename = await exportExcelOrCsv(
          activeCase.id,
          {
            format: excelFormat,
            only_tagged: onlyTagged,
            context_window: contextWindow,
            include_ai_appendix: includeAiAppendix,
            include_audit_log: includeAuditLog,
            source_id: scopedSource,
            message_ids: scopedIds,
            bates_prefix: batesPrefix.trim() || "ELN01-",
          },
          setExportStage
        );
      }
      setExportStage("done");
      setDownloadedFile(filename);
    } catch (err) {
      setExportStage("idle");
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const stageLabel =
    exportStage === "preparing"
      ? "Preparing messages & context…"
      : exportStage === "rendering"
        ? tab === "pdf"
          ? "Rendering Bates PDF exhibit…"
          : tab === "rsmf"
            ? "Packaging Relativity RSMF archive…"
            : "Writing Excel / CSV sheets…"
        : exportStage === "saving"
          ? "Saving file…"
          : "";

  const stagePercent =
    exportStage === "preparing"
      ? 25
      : exportStage === "rendering"
        ? 68
        : exportStage === "saving"
          ? 94
          : exportStage === "done"
            ? 100
            : 0;

  return (
    <AnimatePresence>
      {open && activeCase && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MODAL_OVERLAY_TRANSITION}
          className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!exporting) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={MODAL_CARD_TRANSITION}
            className="w-full max-w-xl max-h-[90vh] rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Export Forensic Evidence
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Generate Bates-stamped PDF exhibits, Relativity .rsmf packages, or Excel workbooks
                </p>
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={onClose}
                aria-label="Close export modal"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 disabled:opacity-40 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Format Tabs */}
            <div className="px-5 pt-4 grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={exporting}
                onClick={() => setTab("pdf")}
                className={`rounded-lg border p-2.5 text-left transition-colors duration-150 ${
                  tab === "pdf"
                    ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                    : "border-zinc-200 hover:bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                }`}
              >
                <FileText className="w-4 h-4 mb-1" />
                <div className="text-xs font-semibold">PDF Exhibit</div>
                <div className="text-[10px] opacity-75">Bates + OCR + SHA-256</div>
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={() => setTab("rsmf")}
                className={`rounded-lg border p-2.5 text-left transition-colors duration-150 ${
                  tab === "rsmf"
                    ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                    : "border-zinc-200 hover:bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                }`}
              >
                <PackageCheck className="w-4 h-4 mb-1" />
                <div className="text-xs font-semibold">Relativity .rsmf</div>
                <div className="text-[10px] opacity-75">RSMF 2.0 + media</div>
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={() => setTab("excel")}
                className={`rounded-lg border p-2.5 text-left transition-colors duration-150 ${
                  tab === "excel"
                    ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                    : "border-zinc-200 hover:bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                }`}
              >
                <FileSpreadsheet className="w-4 h-4 mb-1" />
                <div className="text-xs font-semibold">Excel / CSV</div>
                <div className="text-[10px] opacity-75">Multi-sheet / UTF-8</div>
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {tab === "pdf" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="export-bates-prefix"
                        className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                      >
                        Bates Prefix
                      </label>
                      <input
                        id="export-bates-prefix"
                        type="text"
                        value={batesPrefix}
                        onChange={(e) => setBatesPrefix(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs font-mono rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="export-matter-number"
                        className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                      >
                        Matter Number
                      </label>
                      <input
                        id="export-matter-number"
                        type="text"
                        value={matterNumber}
                        onChange={(e) => setMatterNumber(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs font-mono rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="export-examiner"
                        className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                      >
                        Examiner
                      </label>
                      <input
                        id="export-examiner"
                        type="text"
                        value={examiner}
                        onChange={(e) => setExaminer(e.target.value)}
                        className="w-full h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="export-case-name"
                      className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                    >
                      Exhibit Case Title
                    </label>
                    <input
                      id="export-case-name"
                      type="text"
                      value={caseName}
                      onChange={(e) => setCaseName(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <label
                      htmlFor="export-include-tags"
                      className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="export-include-tags"
                        type="checkbox"
                        checked={includeTags}
                        onChange={(e) => setIncludeTags(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>Include Coding Tags</span>
                    </label>

                    <label
                      htmlFor="export-include-notes"
                      className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="export-include-notes"
                        type="checkbox"
                        checked={includeNotes}
                        onChange={(e) => setIncludeNotes(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>Include Reviewer Notes</span>
                    </label>

                    <label
                      htmlFor="export-include-ai"
                      className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="export-include-ai"
                        type="checkbox"
                        checked={includeAiAppendix}
                        onChange={(e) => setIncludeAiAppendix(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>AI-Assisted Review Appendix</span>
                    </label>

                    <label
                      htmlFor="export-include-audit"
                      className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="export-include-audit"
                        type="checkbox"
                        checked={includeAuditLog}
                        onChange={(e) => setIncludeAuditLog(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>Reviewer Audit Log Appendix</span>
                    </label>
                  </div>
                </div>
              )}

              {tab === "rsmf" && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 text-xs text-zinc-600 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">
                    Relativity Short Message Format (RSMF 2.0.0)
                  </p>
                  <p className="leading-relaxed">
                    Packages an RFC-5322 email envelope (<code className="font-mono">X-RSMF-Generator: Elnor</code>)
                    and an embedded <code className="font-mono">rsmf.zip</code> containing{" "}
                    <code className="font-mono">rsmf_manifest.json</code> plus every attachment across
                    selected conversations.
                  </p>
                </div>
              )}

              {tab === "excel" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setExcelFormat("xlsx")}
                      className={`rounded-md border px-3 py-2 text-left text-xs ${
                        excelFormat === "xlsx"
                          ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                          : "border-zinc-200 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      <div className="font-semibold">Excel Workbook (.xlsx)</div>
                      <div className="text-[11px] opacity-75">
                        Messages, Manifest &amp; Exceptions
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExcelFormat("csv")}
                      className={`rounded-md border px-3 py-2 text-left text-xs ${
                        excelFormat === "csv"
                          ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                          : "border-zinc-200 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      <div className="font-semibold">Flat Table (.csv)</div>
                      <div className="text-[11px] opacity-75">UTF-8 BOM for Indic &amp; ₹ symbols</div>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="excel-bates-prefix"
                        className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                      >
                        Bates Reference Prefix
                      </label>
                      <input
                        id="excel-bates-prefix"
                        type="text"
                        value={batesPrefix}
                        onChange={(e) => setBatesPrefix(e.target.value)}
                        className="w-40 h-8 px-2.5 text-xs font-mono rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                    {excelFormat === "xlsx" && (
                      <div className="flex items-center gap-3 pb-1">
                        <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeAiAppendix}
                            onChange={(e) => setIncludeAiAppendix(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-zinc-300"
                          />
                          <span>AI_Findings Sheet</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeAuditLog}
                            onChange={(e) => setIncludeAuditLog(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-zinc-300"
                          />
                          <span>Audit_Log Sheet</span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Context Window Selector */}
              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      ± Context Messages
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Include surrounding messages around tagged/selected hits
                    </div>
                  </div>
                  <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-950">
                    {CONTEXT_OPTIONS.map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setContextWindow(val)}
                        className={`px-2.5 py-1 text-[11px] font-mono font-medium rounded transition-colors ${
                          contextWindow === val
                            ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
                            : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
                        }`}
                      >
                        {val === 0 ? "0" : `±${val}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 pt-1">
                  <label
                    htmlFor="export-only-tagged"
                    className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                  >
                    <input
                      id="export-only-tagged"
                      type="checkbox"
                      checked={onlyTagged}
                      onChange={(e) => setOnlyTagged(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                    />
                    <span>Export Only Tagged Messages</span>
                  </label>

                  {checkedMessageIds.length > 0 && (
                    <label
                      htmlFor="export-only-checked"
                      className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="export-only-checked"
                        type="checkbox"
                        checked={onlyChecked}
                        onChange={(e) => setOnlyChecked(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>Checked Selection ({checkedMessageIds.length})</span>
                    </label>
                  )}

                  {hasActiveFilters && (
                    <label
                      htmlFor="export-only-filtered"
                      className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="export-only-filtered"
                        type="checkbox"
                        checked={onlyFiltered}
                        onChange={(e) => setOnlyFiltered(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                      />
                      <span>Filtered View ({visibleMessageIds.length})</span>
                    </label>
                  )}
                </div>
              </div>

              {/* Stepped Export Progress */}
              {exporting && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 space-y-2 dark:border-zinc-800 dark:bg-zinc-950">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{stageLabel}</span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                      {stagePercent}%
                    </span>
                  </div>
                  <ProgressBar value={stagePercent} active heightClass="h-1.5" />
                </div>
              )}

              {error && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  {error}
                </div>
              )}

              {downloadedFile && !exporting && (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      Saved <code className="font-mono font-semibold">{downloadedFile}</code>
                    </span>
                  </div>
                  {window.elnorDesktop?.showItemInFolder &&
                    lastSavedDownload &&
                    lastSavedDownload.filename === downloadedFile && (
                      <button
                        type="button"
                        onClick={() =>
                          window.elnorDesktop?.showItemInFolder?.(lastSavedDownload.savePath)
                        }
                        className="h-7 px-2.5 rounded text-[11px] font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1 shrink-0"
                      >
                        <FolderOpen className="w-3 h-3" />
                        Show in Finder / Folder
                      </button>
                    )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/70 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={exporting}
                onClick={onClose}
                className="h-8 px-3 rounded-md text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                className="h-8 px-3.5 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 inline-flex items-center gap-1.5 shadow-sm transition-colors duration-150"
              >
                {exporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {exporting
                    ? "Exporting…"
                    : tab === "pdf"
                      ? "Download PDF Exhibit"
                      : tab === "rsmf"
                        ? "Download .rsmf Package"
                        : excelFormat === "csv"
                          ? "Download .csv"
                          : "Download .xlsx Workbook"}
                </span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
