import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Hash,
  RotateCcw,
  ScanText,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  getCaseDocumentDownloadUrl,
  getCaseDocumentPreviewInfo,
  getCaseDocumentPreviewPageUrl,
  getMediaUrl,
  getSourcePreviewInfo,
  getSourcePreviewPageUrl,
} from "../api/client";
import type { PreviewInfo, PreviewTarget } from "../types";
import { formatBytes } from "../utils/format";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";

interface EvidenceViewerModalProps {
  target: PreviewTarget | null;
  onClose: () => void;
}

export function EvidenceViewerModal({ target, onClose }: EvidenceViewerModalProps) {
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [pageLoading, setPageLoading] = useState(false);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [showTextPanel, setShowTextPanel] = useState(true);
  const [copiedHash, setCopiedHash] = useState(false);

  useEffect(() => {
    if (!target) {
      setInfo(null);
      setError(null);
      return;
    }
    setZoom(1);
    setPage(1);
    setActiveSheetIdx(0);
    setCopiedHash(false);
    setError(null);
    setLoading(true);

    const load =
      target.mode === "document" && target.docId
        ? getCaseDocumentPreviewInfo(target.caseId, target.docId)
        : target.sourceId && target.relPath
          ? getSourcePreviewInfo(target.sourceId, target.relPath)
          : Promise.reject(new Error("Missing preview target identifier."));

    load
      .then((res) => {
        setInfo(res);
        if (res.kind === "pdf") setPageLoading(true);
        const hasExtracted = Boolean(
          res.text_preview ||
            target.ocrText ||
            target.transcriptEn ||
            target.transcript
        );
        setShowTextPanel(hasExtracted && (res.kind === "image" || res.kind === "pdf"));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to load attachment preview.");
      })
      .finally(() => setLoading(false));
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (info?.kind === "pdf") {
        if (e.key === "ArrowRight" && page < info.page_count) {
          setPage((p) => p + 1);
          setPageLoading(true);
        } else if (e.key === "ArrowLeft" && page > 1) {
          setPage((p) => p - 1);
          setPageLoading(true);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, onClose, info, page]);

  const rawFileUrl = target
    ? target.mode === "document" && target.docId
      ? getCaseDocumentDownloadUrl(target.caseId, target.docId)
      : target.sourceId && target.relPath
        ? getMediaUrl(target.sourceId, target.relPath)
        : ""
    : "";

  const pdfPageUrl =
    target && info?.kind === "pdf"
      ? target.mode === "document" && target.docId
        ? getCaseDocumentPreviewPageUrl(target.caseId, target.docId, page)
        : target.sourceId && target.relPath
          ? getSourcePreviewPageUrl(target.sourceId, target.relPath, page)
          : ""
      : "";

  const shaDigest = info?.sha256 || target?.sha256 || "";
  const extractedSideText =
    target?.ocrText ||
    target?.transcriptEn ||
    target?.transcript ||
    info?.text_preview ||
    "";

  const handleCopySha = async () => {
    if (!shaDigest) return;
    try {
      await navigator.clipboard.writeText(shaDigest);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1500);
    } catch {
      /* ignore */
    }
  };

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MODAL_OVERLAY_TRANSITION}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-zinc-950/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={MODAL_CARD_TRANSITION}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl h-[88vh] rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header Toolbar */}
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-zinc-50 dark:bg-[#111113]">
              <div className="min-w-0 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 flex items-center justify-center shrink-0">
                  {info?.kind === "xlsx" ? (
                    <FileSpreadsheet className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                  ) : info?.kind === "binary" ? (
                    <FileArchive className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                  ) : (
                    <FileText className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                    {target.filename}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    <span>{formatBytes(info?.size_bytes ?? target.sizeBytes ?? null)}</span>
                    {info?.mime_type && (
                      <>
                        <span>·</span>
                        <span>{info.mime_type}</span>
                      </>
                    )}
                    {shaDigest && (
                      <>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={handleCopySha}
                          title={`Copy SHA-256: ${shaDigest}`}
                          className="inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-zinc-100"
                        >
                          <Hash className="w-3 h-3" />
                          <span>{shaDigest.slice(0, 16)}…</span>
                          {copiedHash ? (
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {info?.kind === "pdf" && info.page_count > 0 && (
                  <div className="flex items-center rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 overflow-hidden mr-1">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => {
                        setPage((p) => Math.max(1, p - 1));
                        setPageLoading(true);
                      }}
                      aria-label="Previous PDF page"
                      className="p-1.5 text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 text-[11px] font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                      Page {page} / {info.page_count}
                    </span>
                    <button
                      type="button"
                      disabled={page >= info.page_count}
                      onClick={() => {
                        setPage((p) => Math.min(info.page_count, p + 1));
                        setPageLoading(true);
                      }}
                      aria-label="Next PDF page"
                      className="p-1.5 text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {(info?.kind === "image" || info?.kind === "pdf") && (
                  <>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      aria-label="Zoom out"
                      className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums px-1 text-zinc-600 dark:text-zinc-300">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                      aria-label="Zoom in"
                      className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      aria-label="Reset zoom"
                      className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {extractedSideText && (
                  <button
                    type="button"
                    onClick={() => setShowTextPanel((v) => !v)}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium border inline-flex items-center gap-1.5 ${
                      showTextPanel
                        ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                    }`}
                  >
                    <ScanText className="w-3.5 h-3.5" />
                    <span>Extracted Text / OCR</span>
                  </button>
                )}

                {rawFileUrl && (
                  <a
                    href={rawFileUrl}
                    download={target.filename}
                    target="_blank"
                    rel="noreferrer"
                    className="h-7 px-2.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 text-[11px] font-medium inline-flex items-center gap-1 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <Download className="w-3 h-3" />
                    <span>Save Copy</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close evidence viewer"
                  className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 ml-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body Split: Main Preview + Optional Extracted Text Drawer */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div className="flex-1 min-w-0 overflow-auto bg-zinc-100/70 dark:bg-zinc-900/50 p-5 flex items-center justify-center">
                {loading ? (
                  <div className="w-full max-w-2xl rounded-xl border border-zinc-200 bg-white p-6 space-y-4 dark:border-zinc-800 dark:bg-zinc-950 animate-pulse">
                    <div className="h-4 w-48 rounded bg-zinc-200 dark:bg-zinc-800" />
                    <div className="h-72 w-full rounded-lg bg-zinc-100 dark:bg-zinc-900" />
                    <div className="h-3 w-2/3 rounded bg-zinc-200 dark:bg-zinc-800" />
                  </div>
                ) : error ? (
                  <div className="max-w-md rounded-xl border border-zinc-200 bg-white p-6 text-center space-y-3 dark:border-zinc-800 dark:bg-zinc-950">
                    <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      Preview unavailable
                    </p>
                    <p className="text-[11px] text-zinc-500">{error}</p>
                    {rawFileUrl && (
                      <a
                        href={rawFileUrl}
                        download={target.filename}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-zinc-950 text-white text-xs font-medium dark:bg-white dark:text-zinc-950"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Download / Open Externally
                      </a>
                    )}
                  </div>
                ) : info?.kind === "image" ? (
                  <img
                    src={rawFileUrl}
                    alt={target.filename}
                    style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
                    className="max-h-full max-w-full object-contain rounded-lg shadow-lg border border-zinc-200 dark:border-zinc-800 bg-white transition-transform duration-150"
                  />
                ) : info?.kind === "pdf" ? (
                  <div className="relative flex flex-col items-center justify-center min-h-full">
                    {pageLoading && (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <div className="w-[560px] h-[740px] rounded-lg border border-zinc-200 bg-white/90 dark:border-zinc-800 dark:bg-zinc-950/90 animate-pulse" />
                      </div>
                    )}
                    <img
                      key={`${pdfPageUrl}`}
                      src={pdfPageUrl}
                      alt={`${target.filename} page ${page}`}
                      onLoad={() => setPageLoading(false)}
                      onError={() => setPageLoading(false)}
                      style={{ transform: `scale(${zoom})`, transformOrigin: "top center" }}
                      className="max-w-full max-h-[74vh] object-contain rounded-lg shadow-lg border border-zinc-200 dark:border-zinc-700 bg-white transition-transform duration-150"
                    />
                  </div>
                ) : info?.kind === "docx" ? (
                  <div className="self-start w-full max-w-3xl rounded-xl border border-zinc-200 bg-white p-6 sm:p-8 shadow-sm space-y-3 dark:border-zinc-800 dark:bg-zinc-950">
                    {info.docx_blocks.length === 0 ? (
                      <p className="text-xs text-zinc-500">Document contains no visible text.</p>
                    ) : (
                      info.docx_blocks.map((block, idx) => {
                        if (block.type === "heading") {
                          return (
                            <h3
                              key={idx}
                              className={`font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 pt-2 ${
                                block.level === 1 ? "text-base" : "text-sm"
                              }`}
                            >
                              {block.text}
                            </h3>
                          );
                        }
                        if (block.type === "table") {
                          return (
                            <div
                              key={idx}
                              className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800 my-2"
                            >
                              <table className="w-full text-left border-collapse text-xs">
                                <tbody>
                                  {block.rows.map((row, rIdx) => (
                                    <tr
                                      key={rIdx}
                                      className={
                                        rIdx === 0
                                          ? "bg-zinc-900 text-white dark:bg-zinc-800 font-semibold"
                                          : "border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                                      }
                                    >
                                      {row.map((cell, cIdx) => (
                                        <td
                                          key={cIdx}
                                          className="px-3 py-2 border-r last:border-r-0 border-zinc-200/70 dark:border-zinc-800"
                                        >
                                          {cell}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          );
                        }
                        return (
                          <p
                            key={idx}
                            className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200"
                          >
                            {block.text}
                          </p>
                        );
                      })
                    )}
                    {info.truncated && (
                      <p className="text-[11px] font-mono text-zinc-400 pt-2">
                        Preview truncated at display limit. Save a copy to view full document.
                      </p>
                    )}
                  </div>
                ) : info?.kind === "xlsx" ? (
                  <div className="self-start w-full max-w-5xl rounded-xl border border-zinc-200 bg-white overflow-hidden shadow-sm flex flex-col dark:border-zinc-800 dark:bg-zinc-950">
                    {info.xlsx_sheets.length > 0 ? (
                      <>
                        <div className="px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {info.xlsx_sheets.map((s, idx) => (
                              <button
                                key={s.name}
                                type="button"
                                onClick={() => setActiveSheetIdx(idx)}
                                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                                  activeSheetIdx === idx
                                    ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
                                    : "text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                }`}
                              >
                                {s.name}
                              </button>
                            ))}
                          </div>
                          <span className="text-[10px] font-mono text-zinc-500">
                            {info.xlsx_sheets[activeSheetIdx]?.total_rows ?? 0} rows ×{" "}
                            {info.xlsx_sheets[activeSheetIdx]?.total_cols ?? 0} cols
                            {info.xlsx_sheets[activeSheetIdx]?.truncated ? " (capped preview)" : ""}
                          </span>
                        </div>
                        <div className="overflow-auto max-h-[66vh]">
                          <table className="w-full text-left border-collapse text-xs">
                            <tbody>
                              {(info.xlsx_sheets[activeSheetIdx]?.rows ?? []).map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className={
                                    rIdx === 0
                                      ? "sticky top-0 z-10 bg-zinc-900 text-white dark:bg-zinc-800 font-semibold"
                                      : "border-t border-zinc-200 dark:border-zinc-800 odd:bg-white even:bg-zinc-50/50 dark:odd:bg-zinc-950 dark:even:bg-zinc-900/40"
                                  }
                                >
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="px-3 py-2 border-r last:border-r-0 border-zinc-200/70 dark:border-zinc-800 whitespace-nowrap font-mono text-[11px]"
                                    >
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : (
                      <div className="p-6 text-xs text-zinc-500">Workbook has no sheets.</div>
                    )}
                  </div>
                ) : info?.kind === "video" ? (
                  <video
                    controls
                    preload="metadata"
                    src={rawFileUrl}
                    className="max-h-[72vh] max-w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-black"
                  />
                ) : info?.kind === "audio" ? (
                  <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-6 space-y-3 dark:border-zinc-800 dark:bg-zinc-950">
                    <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {target.filename}
                    </p>
                    <audio controls preload="metadata" src={rawFileUrl} className="w-full" />
                  </div>
                ) : info?.kind === "text" ? (
                  <pre className="self-start w-full max-w-3xl rounded-xl border border-zinc-200 bg-white p-5 text-xs font-mono text-zinc-800 whitespace-pre-wrap leading-relaxed dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">
                    {info.text_preview}
                  </pre>
                ) : (
                  <div className="max-w-md rounded-xl border border-zinc-200 bg-white p-6 text-center space-y-3 dark:border-zinc-800 dark:bg-zinc-950">
                    <FileArchive className="w-8 h-8 text-zinc-400 mx-auto" />
                    <p className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                      {target.filename}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      In-app preview is not supported for {info?.mime_type || "this file type"}.
                      Save or open externally in a dedicated system viewer.
                    </p>
                    {shaDigest && (
                      <div className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-2 text-[10px] font-mono break-all text-zinc-600 dark:text-zinc-300">
                        SHA-256: {shaDigest}
                      </div>
                    )}
                    {rawFileUrl && (
                      <a
                        href={rawFileUrl}
                        download={target.filename}
                        className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-zinc-950 text-white text-xs font-medium dark:bg-white dark:text-zinc-950"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open / Download File
                      </a>
                    )}
                  </div>
                )}
              </div>

              {showTextPanel && extractedSideText && (
                <aside className="w-80 shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 overflow-y-auto space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Extracted Text / OCR
                  </div>
                  <pre className="text-xs font-mono leading-relaxed text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap break-words">
                    {extractedSideText}
                  </pre>
                </aside>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
