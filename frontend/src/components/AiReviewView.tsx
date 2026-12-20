import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  Cpu,
  Loader2,
  MessageSquare,
  Play,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  acceptAiFinding,
  cancelAiReview,
  dismissAiFinding,
  getAiStatus,
  getMessageContextWindow,
  startAiReview,
} from "../api/client";
import type {
  AiFinding,
  AiStatusResponse,
  CaseSummary,
  MessageItem,
} from "../types";
import { formatBytes, formatTimeOnly } from "../utils/format";
import { FAST, EASE_OUT, VIEW_CROSSFADE_TRANSITION } from "../utils/motion";
import { formatEta, formatSpeed } from "../utils/progress";
import { ProgressBar } from "./ProgressBar";

interface AiReviewViewProps {
  activeCase: CaseSummary;
  aiEnabled: boolean;
  onToggleAiEnabled: (next: boolean) => void;
  aiStatus: AiStatusResponse | null;
  onAiStatusChange: (next: AiStatusResponse) => void;
  onJumpToSeq: (seqNum: number, messageId?: number) => void;
  onRefreshCaseMessages: () => Promise<void>;
}

const RELEVANCE_BADGE: Record<string, string> = {
  high: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200",
  medium:
    "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200",
  low: "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

function renderSummaryWithCitations(
  text: string,
  onJumpToSeq: (seqNum: number) => void
): ReactNode {
  const parts = text.split(/(\[MSG\s*#?\d+\])/gi);
  return parts.map((part, idx) => {
    const match = part.match(/\[MSG\s*#?(\d+)\]/i);
    if (!match) return <Fragment key={idx}>{part}</Fragment>;
    const seq = Number(match[1]);
    return (
      <button
        key={idx}
        type="button"
        onClick={() => onJumpToSeq(seq)}
        className="mx-0.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-zinc-900 text-white font-mono text-[11px] hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
      >
        <span>MSG #{seq}</span>
        <ArrowUpRight className="w-3 h-3" />
      </button>
    );
  });
}

export function AiReviewView({
  activeCase,
  aiEnabled,
  onToggleAiEnabled,
  aiStatus,
  onAiStatusChange,
  onJumpToSeq,
  onRefreshCaseMessages,
}: AiReviewViewProps) {
  const [modelId, setModelId] = useState("gemma-3-4b-it");
  const [triageMode, setTriageMode] = useState<"smart" | "exhaustive">("smart");
  const [relevanceFilter, setRelevanceFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [actionBusyId, setActionBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [draftNotes, setDraftNotes] = useState<Record<number, string>>({});
  const [expandedCtx, setExpandedCtx] = useState<Record<number, MessageItem[] | "loading">>({});

  useEffect(() => {
    if (!aiEnabled) return;
    getAiStatus(activeCase.id)
      .then(onAiStatusChange)
      .catch(() => {
        /* ignore */
      });
  }, [activeCase.id, aiEnabled, onAiStatusChange]);

  const isBusy =
    aiStatus?.status === "downloading" || aiStatus?.status === "running";

  const handleRun = async () => {
    setErrorMsg(null);
    setExpandedCtx({});
    try {
      const next = await startAiReview(activeCase.id, {
        triage_mode: triageMode,
        model_id: modelId,
      });
      onAiStatusChange(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to start AI review.");
    }
  };

  const handleCancel = async () => {
    try {
      const next = await cancelAiReview(activeCase.id);
      onAiStatusChange(next);
    } catch {
      /* ignore */
    }
  };

  const handleAccept = async (f: AiFinding) => {
    setActionBusyId(f.id);
    const customNote =
      draftNotes[f.id] !== undefined ? draftNotes[f.id] : f.suggested_note;
    try {
      const updated = await acceptAiFinding(activeCase.id, f.id, customNote);
      if (aiStatus) {
        onAiStatusChange({
          ...aiStatus,
          findings: aiStatus.findings.map((item) =>
            item.id === updated.id ? updated : item
          ),
        });
      }
      await onRefreshCaseMessages();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to accept finding.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDismiss = async (f: AiFinding) => {
    setActionBusyId(f.id);
    try {
      const updated = await dismissAiFinding(activeCase.id, f.id);
      if (aiStatus) {
        onAiStatusChange({
          ...aiStatus,
          findings: aiStatus.findings.map((item) =>
            item.id === updated.id ? updated : item
          ),
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to dismiss finding.");
    } finally {
      setActionBusyId(null);
    }
  };

  const toggleContextPeek = async (f: AiFinding) => {
    if (expandedCtx[f.id]) {
      setExpandedCtx((prev) => {
        const next = { ...prev };
        delete next[f.id];
        return next;
      });
      return;
    }
    setExpandedCtx((prev) => ({ ...prev, [f.id]: "loading" }));
    try {
      const msgs = await getMessageContextWindow(activeCase.id, f.message_id, 2);
      setExpandedCtx((prev) => ({ ...prev, [f.id]: msgs }));
    } catch {
      setExpandedCtx((prev) => {
        const next = { ...prev };
        delete next[f.id];
        return next;
      });
    }
  };

  if (!aiEnabled) {
    return (
      <main className="flex-1 min-w-0 bg-white dark:bg-zinc-950 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={VIEW_CROSSFADE_TRANSITION}
          className="max-w-lg w-full rounded-xl border border-zinc-200 bg-zinc-50/70 p-7 dark:border-zinc-800 dark:bg-[#111113]"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-lg bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 flex items-center justify-center">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Built-In Local AI Review
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Optional local review · Grounded strictly in your case allegations
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            Elnor includes a built-in local <strong>Gemma</strong> model runner with zero
            external setup. When enabled, it evaluates high-signal conversation sessions
            alongside OCR receipts, voice transcripts, and Reference Documents to draft
            cited findings and nuanced Reviewer Notes.
          </p>

          <div className="mt-4 grid grid-cols-3 gap-2 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
            <div className="rounded-md border border-zinc-200 bg-white px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-950">
              Local Gemma Only
            </div>
            <div className="rounded-md border border-zinc-200 bg-white px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-950">
              Citation Guarded
            </div>
            <div className="rounded-md border border-zinc-200 bg-white px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-950">
              Audit Logged
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between gap-3">
            <span className="text-[11px] text-zinc-400">
              No case data ever leaves your device.
            </span>
            <button
              type="button"
              onClick={() => onToggleAiEnabled(true)}
              className="h-9 px-4 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1.5 shrink-0"
            >
              <Cpu className="w-3.5 h-3.5" />
              Enable Local AI Review
            </button>
          </div>
        </motion.div>
      </main>
    );
  }

  const findings = aiStatus?.findings ?? [];
  const filteredFindings = findings.filter((f) => {
    if (relevanceFilter !== "all" && f.relevance !== relevanceFilter) return false;
    if (statusFilter !== "all" && f.status !== statusFilter) return false;
    return true;
  });

  const downloadPct =
    aiStatus?.total_bytes && aiStatus.total_bytes > 0
      ? Math.min(100, Math.round((aiStatus.downloaded_bytes / aiStatus.total_bytes) * 100))
      : aiStatus?.percent ?? 0;
  const windowPct =
    aiStatus?.windows_total && aiStatus.windows_total > 0
      ? Math.min(
          100,
          Math.round((aiStatus.windows_completed / aiStatus.windows_total) * 100)
        )
      : aiStatus?.percent ?? 0;

  const uniqueAllegationsCount = new Set(
    findings.map((f) => f.allegation_id).filter(Boolean)
  ).size;

  const selectedModelMeta = (aiStatus?.available_models ?? []).find(
    (m) => m.id === modelId
  );

  return (
    <main className="flex-1 min-w-0 bg-white dark:bg-zinc-950 overflow-y-auto px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 pb-12">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                Local AI Review
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Local AI Review · Grounded in {activeCase.allegations.length} allegation
                {activeCase.allegations.length === 1 ? "" : "s"} &amp;{" "}
                {activeCase.documents.length} reference document
                {activeCase.documents.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleAiEnabled(false)}
              className="h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
            >
              Disable AI Tab
            </button>
            {isBusy ? (
              <button
                type="button"
                onClick={handleCancel}
                className="h-8 px-3.5 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1.5"
              >
                <Square className="w-3 h-3" />
                {aiStatus?.status === "downloading" ? "Cancel Download" : "Cancel Run"}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="h-8 px-3.5 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1.5 shadow-sm"
              >
                <Play className="w-3 h-3" />
                <span>Run AI Review</span>
              </button>
            )}
          </div>
        </div>

        {/* Built-In Gemma Configuration Card */}
        <section className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-[#111113]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="ai-gemma-tier"
                className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                Built-In Local Gemma Model
              </label>
              <select
                id="ai-gemma-tier"
                value={modelId}
                disabled={isBusy}
                onChange={(e) => setModelId(e.target.value)}
                className="w-full h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value="gemma-3-4b-it">Gemma 3 4B · Fast Local Review (~2.5 GB)</option>
                <option value="gemma-4-12b">Gemma 4 12B · Deep Local Review (~7.5 GB)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="ai-review-scope"
                className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                Session Window Mode
              </label>
              <div
                id="ai-review-scope"
                className="grid grid-cols-2 rounded-md border border-zinc-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-950"
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTriageMode("smart")}
                  className={`h-7 text-[11px] font-medium rounded transition-colors ${
                    triageMode === "smart"
                      ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
                  }`}
                >
                  Focused Sessions
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTriageMode("exhaustive")}
                  className={`h-7 text-[11px] font-medium rounded transition-colors ${
                    triageMode === "exhaustive"
                      ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
                  }`}
                >
                  Full Thread Sweep
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>
              {selectedModelMeta?.installed
                ? `Model cached locally (${formatBytes(selectedModelMeta.file_size_bytes)})`
                : "On first run, Elnor downloads this local Gemma model cleanly with pause/resume support."}
            </span>
            <span>Never modifies manual tags without clicking Accept.</span>
          </div>
        </section>

        {/* Live Progress Strip (Model Download or Window Execution) */}
        {aiStatus && (isBusy || aiStatus.status === "cancelled") && (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-2.5 dark:border-zinc-800 dark:bg-[#111113]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-2">
                {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                <span>{aiStatus.current_stage || "Processing…"}</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-zinc-600 dark:text-zinc-300">
                {aiStatus.status === "downloading"
                  ? `${downloadPct}% (${formatBytes(aiStatus.downloaded_bytes)} / ${formatBytes(
                      aiStatus.total_bytes
                    )})` +
                    (aiStatus.download_speed_bps
                      ? ` · ${formatSpeed(aiStatus.download_speed_bps)}`
                      : "") +
                    ` · ${formatEta(aiStatus.eta_seconds)}`
                  : aiStatus.windows_total > 0
                    ? `Window ${aiStatus.windows_completed} of ${aiStatus.windows_total} · ${windowPct}% · ${formatEta(
                        aiStatus.eta_seconds
                      )}`
                    : `${aiStatus.percent}% · ${formatEta(aiStatus.eta_seconds)}`}
              </span>
            </div>
            <ProgressBar
              value={aiStatus.status === "downloading" ? downloadPct : windowPct}
              active={isBusy}
              heightClass="h-1.5"
            />
          </div>
        )}

        {/* Peak-End Completion Banner */}
        {aiStatus?.status === "completed" && !isBusy && (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs flex items-center justify-between gap-3 dark:border-zinc-800 dark:bg-[#111113]">
            <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                Review complete · <strong>{findings.length}</strong> grounded finding
                {findings.length === 1 ? "" : "s"} ready across{" "}
                <strong>{Math.max(1, uniqueAllegationsCount)}</strong> allegation
                {uniqueAllegationsCount === 1 ? "" : "s"}
              </span>
            </div>
          </div>
        )}

        {(errorMsg || (aiStatus?.status === "error" && aiStatus.error)) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg || aiStatus?.error}</span>
          </div>
        )}

        {/* Executive Summary */}
        {aiStatus?.summary && (
          <section className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-2 dark:border-zinc-800 dark:bg-[#111113]">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Executive Investigation Summary
              </h2>
              <span className="text-[10px] font-mono text-zinc-400">
                {aiStatus.summary.findings_count} cited items
              </span>
            </div>
            <div className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap">
              {renderSummaryWithCitations(aiStatus.summary.summary_text, onJumpToSeq)}
            </div>
          </section>
        )}

        {/* Cited Findings List */}
        {findings.length > 0 && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                Cited Findings ({filteredFindings.length}/{findings.length})
              </h2>
              <div className="flex items-center gap-2">
                <select
                  value={relevanceFilter}
                  onChange={(e) => setRelevanceFilter(e.target.value)}
                  className="h-7 px-2 text-[11px] rounded-md border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="all">All Relevance</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-7 px-2 text-[11px] rounded-md border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="all">All Status</option>
                  <option value="pending">Review Queue</option>
                  <option value="accepted">Accepted</option>
                  <option value="dismissed">Dismissed</option>
                </select>
              </div>
            </div>

            <div className="space-y-3">
              {filteredFindings.map((f) => {
                const ctxEntry = expandedCtx[f.id];
                const noteDraft =
                  draftNotes[f.id] !== undefined ? draftNotes[f.id] : f.suggested_note;

                return (
                  <div
                    key={f.id}
                    className={`rounded-xl border p-4 space-y-2.5 transition-colors ${
                      f.status === "dismissed"
                        ? "border-zinc-200 bg-zinc-50/40 opacity-60 dark:border-zinc-800 dark:bg-zinc-950"
                        : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#111113]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase border ${
                            RELEVANCE_BADGE[f.relevance] ?? RELEVANCE_BADGE.medium
                          }`}
                        >
                          {f.relevance}
                        </span>
                        {f.allegation_id && (
                          <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-mono dark:bg-zinc-100 dark:text-zinc-950">
                            {f.allegation_id}
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded border border-zinc-200 bg-zinc-50 text-[10px] font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                          {f.stance}
                        </span>
                        <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                          MSG #{f.message_seq} · {f.sender}
                        </span>
                        <span className="text-[10px] font-mono text-zinc-400">
                          {f.source_label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleContextPeek(f)}
                          className="h-7 px-2 rounded text-[11px] font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 inline-flex items-center gap-1"
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>Context (±2 msgs)</span>
                          <ChevronDown
                            className={`w-3 h-3 transition-transform duration-150 ${
                              ctxEntry ? "rotate-180" : ""
                            }`}
                          />
                        </button>

                        <button
                          type="button"
                          onClick={() => onJumpToSeq(f.message_seq, f.message_id)}
                          className="h-7 px-2.5 rounded text-[11px] font-medium border border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 inline-flex items-center gap-1"
                        >
                          <span>Jump to #{f.message_seq}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>

                        {f.status !== "accepted" && (
                          <button
                            type="button"
                            disabled={actionBusyId === f.id}
                            onClick={() => handleAccept(f)}
                            className="h-7 px-2.5 rounded text-[11px] font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" />
                            <span>
                              {f.suggested_tag ? `Accept (${f.suggested_tag})` : "Accept"}
                            </span>
                          </button>
                        )}

                        {f.status !== "dismissed" && (
                          <button
                            type="button"
                            disabled={actionBusyId === f.id}
                            onClick={() => handleDismiss(f)}
                            className="h-7 px-2 rounded text-[11px] font-medium border border-zinc-200 text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-100 inline-flex items-center gap-1"
                          >
                            <X className="w-3 h-3" />
                            Dismiss
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed">
                      {f.rationale}
                    </p>

                    {f.body_preview && (
                      <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 line-clamp-2 border-l-2 border-zinc-200 dark:border-zinc-700 pl-2">
                        {f.body_preview}
                      </p>
                    )}

                    {/* Inline Editable Reviewer Note Preview */}
                    {(noteDraft || f.status === "pending") && (
                      <div className="pt-1 space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          <span>Auto-Drafted Reviewer Note (Applied on Accept)</span>
                          {f.status === "accepted" && (
                            <span className="text-emerald-600 dark:text-emerald-400 normal-case font-medium">
                              Applied to Reviewer Notes
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          disabled={f.status === "accepted"}
                          value={noteDraft}
                          onChange={(e) =>
                            setDraftNotes((prev) => ({ ...prev, [f.id]: e.target.value }))
                          }
                          placeholder="Nuanced Reviewer Note attached automatically on Accept…"
                          className="w-full rounded-md border border-zinc-200 bg-zinc-50/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-zinc-800 focus:outline-none focus:ring-1 focus:ring-zinc-950/20 disabled:opacity-70 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
                        />
                      </div>
                    )}

                    {/* Collapsible ±2 Context Peek */}
                    {ctxEntry && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: FAST, ease: EASE_OUT }}
                        className="rounded-lg border border-zinc-200 bg-zinc-50/80 p-3 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        {ctxEntry === "loading" ? (
                          <div className="text-[11px] text-zinc-400 flex items-center gap-2">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Loading surrounding messages…</span>
                          </div>
                        ) : (
                          ctxEntry.map((cm) => {
                            const isTarget = cm.id === f.message_id;
                            return (
                              <div
                                key={cm.id}
                                className={`rounded px-2.5 py-1.5 text-[11px] ${
                                  isTarget
                                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-medium"
                                    : "text-zinc-600 dark:text-zinc-400"
                                }`}
                              >
                                <span className="font-mono text-[10px] mr-2 opacity-75">
                                  #{cm.seq_num} · {formatTimeOnly(cm.timestamp_local)}
                                </span>
                                <span className="font-semibold mr-1.5">{cm.sender}:</span>
                                <span>{cm.body || cm.attachment_name || ""}</span>
                              </div>
                            );
                          })
                        )}
                      </motion.div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
