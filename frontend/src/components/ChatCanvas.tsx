import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckSquare,
  CornerDownRight,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  Languages,
  Layers,
  Plus,
  ScanText,
  StickyNote,
  Volume2,
  X,
  ZoomIn,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { getMediaUrl } from "../api/client";
import type { CaseSummary, FilterState, MessageItem } from "../types";
import {
  CODING_TAGS,
  extractDateKey,
  extractSearchTerms,
  formatBytes,
  formatDatePill,
  formatTimeOnly,
  getParticipantDotColor,
  getTagBadgeClass,
  getTagDotClass,
  isAudioAttachment,
  isImageAttachment,
  TAG_COLOR_DOT,
} from "../utils/format";
import { VIEW_CROSSFADE_TRANSITION } from "../utils/motion";

export interface ReturnContextBanner {
  label: string;
  onReturn: () => void;
}

interface ChatCanvasProps {
  activeCase: CaseSummary | null;
  filters: FilterState;
  messages: MessageItem[];
  loadingMessages: boolean;
  selectedMessageId: number | null;
  checkedMessageIds: number[];
  activeMatchMessageId: number | null;
  flashNonce: number;
  searchQuery: string;
  timeDisplayMode: "local" | "utc";
  returnBanner: ReturnContextBanner | null;
  onDismissReturnBanner: () => void;
  onChangeFilters: (next: FilterState) => void;
  onSelectMessage: (msg: MessageItem, shiftKey?: boolean) => void;
  onToggleCheckMessage: (msg: MessageItem, shiftKey: boolean) => void;
  onClearChecked: () => void;
  onSelectAllChecked: (visibleIds: number[]) => void;
  onBulkApplyTag: (tagLabel: string) => void;
  onBulkExportSelected: () => void;
  onOpenPreview: (msg: MessageItem) => void;
  onViewInContext: (msg: MessageItem) => void;
  onJumpToMsg: (evidenceSourceId: string, seqNum: number) => void;
  onOpenNewCase: () => void;
  onLoadDemo: () => void;
  loadingDemo: boolean;
}

function getOcrPreviewText(ocrText: string, terms: string[]): string {
  const flat = ocrText.replace(/\s+/g, " ").trim();
  if (!terms.length || !flat) return flat;
  const lower = flat.toLowerCase();
  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1) {
      if (idx < 75) return flat;
      const start = Math.max(0, idx - 55);
      const slice = flat.slice(start, start + 220);
      return `${start > 0 ? "…" : ""}${slice}${start + 220 < flat.length ? "…" : ""}`;
    }
  }
  return flat;
}

function renderHighlightedText(text: string, terms: string[]): ReactNode {
  if (!terms.length || !text) return text;
  const escaped = terms
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter(Boolean);
  if (!escaped.length) return text;
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, i) => {
    const isHit = terms.some((t) => part.toLowerCase() === t.toLowerCase());
    if (!isHit) return <Fragment key={i}>{part}</Fragment>;
    return (
      <mark
        key={i}
        className="rounded-sm bg-amber-200/95 px-0.5 text-zinc-950 dark:bg-amber-300 dark:text-zinc-950"
      >
        {part}
      </mark>
    );
  });
}

function getAttachmentIcon(filename: string | null, mime: string | null) {
  const lower = (filename || "").toLowerCase();
  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm") || mime?.includes("spreadsheet")) {
    return FileSpreadsheet;
  }
  if (lower.endsWith(".mp4") || lower.endsWith(".mov") || lower.endsWith(".webm") || mime?.startsWith("video/")) {
    return Film;
  }
  return FileText;
}

export function ChatCanvas({
  activeCase,
  filters,
  messages,
  loadingMessages,
  selectedMessageId,
  checkedMessageIds,
  activeMatchMessageId,
  flashNonce,
  searchQuery,
  timeDisplayMode,
  returnBanner,
  onDismissReturnBanner,
  onChangeFilters,
  onSelectMessage,
  onToggleCheckMessage,
  onClearChecked,
  onSelectAllChecked,
  onBulkApplyTag,
  onBulkExportSelected,
  onOpenPreview,
  onViewInContext,
  onJumpToMsg,
  onOpenNewCase,
  onLoadDemo,
  loadingDemo,
}: ChatCanvasProps) {
  const [originalVoiceIds, setOriginalVoiceIds] = useState<Record<number, boolean>>({});
  const [codedFilter, setCodedFilter] = useState<"all" | "coded" | "uncoded">("all");
  const [showSkeleton, setShowSkeleton] = useState(false);

  // Only reveal skeleton if loading exceeds 120ms to keep fast local queries flicker-free
  useEffect(() => {
    if (!loadingMessages) {
      setShowSkeleton(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSkeleton(true), 120);
    return () => window.clearTimeout(timer);
  }, [loadingMessages]);

  const activeSourceId = filters.sourceId;
  const searchTerms = useMemo(() => extractSearchTerms(searchQuery), [searchQuery]);
  const showSourceBadges = Boolean(
    activeCase && activeCase.sources.length > 1 && !activeSourceId
  );
  const checkedSet = useMemo(() => new Set(checkedMessageIds), [checkedMessageIds]);

  const reviewStats = useMemo(() => {
    let coded = 0;
    let hotKey = 0;
    let privileged = 0;
    for (const m of messages) {
      if (m.tags.length > 0) coded += 1;
      if (m.tags.some((t) => t === "Hot / Key" || t === "Key")) hotKey += 1;
      if (m.tags.includes("Privileged")) privileged += 1;
    }
    return { coded, hotKey, privileged };
  }, [messages]);

  const filteredMessages = useMemo(() => {
    if (codedFilter === "all") return messages;
    if (codedFilter === "coded") return messages.filter((m) => m.tags.length > 0);
    return messages.filter((m) => m.tags.length === 0 && !m.is_system);
  }, [messages, codedFilter]);

  const dateGroups = useMemo(() => {
    const groups: { dateKey: string; items: MessageItem[] }[] = [];
    for (const msg of filteredMessages) {
      const displayIso =
        timeDisplayMode === "utc" ? msg.timestamp_utc : msg.timestamp_local;
      const dateKey = extractDateKey(displayIso);
      const last = groups[groups.length - 1];
      if (last && last.dateKey === dateKey) {
        last.items.push(msg);
      } else {
        groups.push({ dateKey, items: [msg] });
      }
    }
    return groups;
  }, [filteredMessages, timeDisplayMode]);

  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; clear: () => void }[] = [];
    if (filters.q.trim()) {
      chips.push({
        key: "q",
        label: `Query: ${filters.q.trim()}`,
        clear: () => onChangeFilters({ ...filters, q: "" }),
      });
    }
    if (filters.sourceId && activeCase) {
      const srcName =
        activeCase.sources.find((s) => s.id === filters.sourceId)?.label ?? "Source";
      chips.push({
        key: "src",
        label: `Source: ${srcName}`,
        clear: () => onChangeFilters({ ...filters, sourceId: "" }),
      });
    }
    if (filters.custodianId && activeCase) {
      const custName =
        activeCase.custodians.find((c) => c.id === filters.custodianId)?.name ?? "Custodian";
      chips.push({
        key: "cust",
        label: `Custodian: ${custName}`,
        clear: () => onChangeFilters({ ...filters, custodianId: "" }),
      });
    }
    if (filters.sender) {
      chips.push({
        key: "sender",
        label: `Sender: ${filters.sender}`,
        clear: () => onChangeFilters({ ...filters, sender: "" }),
      });
    }
    if (filters.tag) {
      chips.push({
        key: "tag",
        label: `Tag: ${filters.tag}`,
        clear: () => onChangeFilters({ ...filters, tag: "" }),
      });
    }
    if (filters.mediaOnly) {
      chips.push({
        key: "media",
        label: "Media Only",
        clear: () => onChangeFilters({ ...filters, mediaOnly: false }),
      });
    }
    if (filters.hasException) {
      chips.push({
        key: "exc",
        label: "Exceptions",
        clear: () => onChangeFilters({ ...filters, hasException: false }),
      });
    }
    if (filters.dateFrom || filters.dateTo) {
      chips.push({
        key: "date",
        label: `${filters.dateFrom || "Start"} -> ${filters.dateTo || "End"}`,
        clear: () => onChangeFilters({ ...filters, dateFrom: "", dateTo: "" }),
      });
    }
    return chips;
  }, [filters, activeCase, onChangeFilters]);

  const showContextAction = activeChips.length > 0 || codedFilter !== "all";

  const quickBulkTags = useMemo(() => {
    if (!activeCase || !activeCase.coding_groups.length) {
      return CODING_TAGS.map((t) => ({ label: t.tag, color: t.color }));
    }
    const items: { label: string; color: string }[] = [];
    for (const grp of activeCase.coding_groups) {
      for (const t of grp.tags) {
        items.push({ label: t.label, color: t.color });
      }
    }
    return items;
  }, [activeCase]);

  if (!activeCase) {
    return (
      <main className="flex-1 min-w-0 bg-white dark:bg-zinc-950 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={VIEW_CROSSFADE_TRANSITION}
          className="max-w-md w-full rounded-xl border border-zinc-200 bg-zinc-50/70 p-8 text-center dark:border-zinc-800 dark:bg-[#111113]"
        >
          <img
            src="./elnor-logo.svg"
            alt="Elnor"
            className="mx-auto mb-4 w-12 h-12 rounded-xl ring-1 ring-zinc-300/80 dark:ring-white/20"
          />
          <h1 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Elnor Forensic Workstation
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Local, court-ready messaging eDiscovery across multi-custodian WhatsApp and
            Telegram archives. Preserved SHA-256 intake, automatic OCR and voice
            indexing, and Bates-stamped PDF / RSMF 2.0 production.
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              aria-label="New Case"
              onClick={onOpenNewCase}
              className="h-9 px-4 rounded-md text-xs font-semibold bg-zinc-950 hover:bg-zinc-800 text-white dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors duration-150"
            >
              <Plus className="w-4 h-4" />
              <span>New Case</span>
            </button>
            <button
              type="button"
              onClick={onLoadDemo}
              disabled={loadingDemo}
              className="h-9 px-4 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5 transition-colors duration-150"
            >
              <Database className="w-3.5 h-3.5 text-zinc-500" />
              <span>{loadingDemo ? "Loading Demo Case…" : "Load Demo Case"}</span>
            </button>
          </div>
          <div className="mt-6 pt-4 border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-3 gap-2 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
            <div>SHA-256 Intake</div>
            <div>Auto OCR &amp; Audio</div>
            <div>PDF · RSMF · XLSX</div>
          </div>
        </motion.div>
      </main>
    );
  }

  return (
    <main className="relative flex-1 min-w-0 bg-white dark:bg-zinc-950 flex flex-col overflow-hidden">
      {/* Quiet 36px Review Progress Strip & Active Filter Chips */}
      {activeCase.sources.length > 0 && (
        <div className="shrink-0 min-h-[38px] px-4 py-1.5 border-b border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-[#111113] flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-zinc-600 dark:text-zinc-300 tabular-nums">
            <span className="font-medium text-zinc-900 dark:text-zinc-100">
              {messages.length} messages · {reviewStats.coded} coded
            </span>
            {reviewStats.hotKey > 0 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-200/70 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 text-[10px]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Hot / Key {reviewStats.hotKey}
              </span>
            )}
            {reviewStats.privileged > 0 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-200/70 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 text-[10px]">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-500" />
                Privileged {reviewStats.privileged}
              </span>
            )}

            {activeChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-zinc-300 bg-white text-zinc-800 text-[10px] font-medium dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                <span className="truncate max-w-[160px]">{chip.label}</span>
                <button
                  type="button"
                  onClick={chip.clear}
                  aria-label={`Remove filter ${chip.label}`}
                  className="text-zinc-400 hover:text-zinc-950 dark:hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>

          <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-800 dark:bg-zinc-900 shrink-0">
            {(["all", "coded", "uncoded"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setCodedFilter(mode)}
                className={`px-2 py-0.5 text-[10px] font-medium rounded capitalize transition-colors ${
                  codedFilter === mode
                    ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Floating Back-to-Filter / Back-to-AI Navigation Pill */}
      <AnimatePresence>
        {returnBanner && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={VIEW_CROSSFADE_TRANSITION}
            className="absolute top-12 right-4 z-30 flex items-center gap-1 rounded-full border border-zinc-300 bg-zinc-950 text-white shadow-xl pl-3 pr-1.5 py-1 text-[11px] font-medium dark:border-zinc-700 dark:bg-white dark:text-zinc-950"
          >
            <button
              type="button"
              onClick={returnBanner.onReturn}
              className="inline-flex items-center gap-1.5 hover:opacity-85"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{returnBanner.label}</span>
            </button>
            <button
              type="button"
              onClick={onDismissReturnBanner}
              aria-label="Dismiss context banner"
              className="p-0.5 rounded-full hover:bg-zinc-800 dark:hover:bg-zinc-200 ml-1"
            >
              <X className="w-3 h-3" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-20">
        <div className="max-w-4xl mx-auto">
          {loadingMessages ? (
            showSkeleton ? (
              <div className="py-6 space-y-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className={`flex ${idx % 2 === 1 ? "justify-end" : "justify-start"}`}
                  >
                    <div className="w-[62%] rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-2 dark:border-zinc-800 dark:bg-zinc-900/60 animate-pulse">
                      <div className="h-3 w-36 rounded bg-zinc-200 dark:bg-zinc-800" />
                      <div className="h-3 w-full rounded bg-zinc-200/80 dark:bg-zinc-800/80" />
                      <div className="h-3 w-3/4 rounded bg-zinc-200/60 dark:bg-zinc-800/60" />
                    </div>
                  </div>
                ))}
              </div>
            ) : null
          ) : activeCase.sources.length === 0 ? (
            <div className="my-12 rounded-xl border border-zinc-200 bg-zinc-50/70 p-8 text-center dark:border-zinc-800 dark:bg-[#111113]">
              <Layers className="w-6 h-6 text-zinc-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Matter created — no chat archives ingested yet
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Click <strong>+ Add Archive</strong> in the sidebar or open{" "}
                <strong>Brief &amp; Docs</strong> to upload WhatsApp or Telegram exports.
              </p>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="my-12 rounded-xl border border-zinc-200 bg-zinc-50/70 p-8 text-center dark:border-zinc-800 dark:bg-[#111113]">
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                No messages match the active filter view.
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Clear active filters or switch back to All messages.
              </p>
            </div>
          ) : (
            <motion.div
              key={`${activeCase.id}-${activeSourceId || "all"}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="space-y-4 pb-10 pt-2"
            >
              {dateGroups.map((group) => (
                <section key={group.dateKey} className="space-y-3">
                  <div className="sticky top-0 z-20 -mx-2 px-2 py-2 bg-white/95 backdrop-blur-sm dark:bg-zinc-950/95 flex justify-center pointer-events-none">
                    <span className="px-3 py-1 rounded-full text-[11px] font-medium border border-zinc-200 bg-zinc-50 text-zinc-600 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
                      {formatDatePill(group.dateKey)}
                    </span>
                  </div>

                  {group.items.map((msg) => {
                    const displayIso =
                      timeDisplayMode === "utc" ? msg.timestamp_utc : msg.timestamp_local;
                    const isSelected = msg.id === selectedMessageId;
                    const isChecked = checkedSet.has(msg.id);
                    const isActiveMatch = msg.id === activeMatchMessageId;
                    const mediaUrl =
                      msg.attachment_rel_path || msg.attachment_name
                        ? getMediaUrl(
                            msg.evidence_source_id,
                            msg.attachment_rel_path || msg.attachment_name || ""
                          )
                        : null;
                    const isImg =
                      !msg.attachment_missing &&
                      isImageAttachment(msg.attachment_mime, msg.attachment_name);
                    const isAudio =
                      !msg.attachment_missing &&
                      isAudioAttachment(msg.attachment_mime, msg.attachment_name);
                    const hasTranslation = Boolean(
                      msg.detected_language &&
                        msg.detected_language !== "en" &&
                        msg.transcript_en
                    );
                    const showingOriginal = Boolean(originalVoiceIds[msg.id]);
                    const AttIcon = getAttachmentIcon(
                      msg.attachment_name,
                      msg.attachment_mime
                    );

                    return msg.is_system ? (
                      <div
                        key={msg.id}
                        id={`msg-row-${msg.id}`}
                        onClick={(e) => onSelectMessage(msg, e.shiftKey)}
                        className="msg-row scroll-mt-14 flex justify-center py-1"
                      >
                        <button
                          type="button"
                          className={`max-w-xl text-center px-3.5 py-1.5 rounded-full text-[11px] border transition-[border-color,background-color,box-shadow] duration-150 ${
                            isSelected
                              ? "border-zinc-950 bg-zinc-100 text-zinc-950 ring-2 ring-zinc-950/15 dark:border-white dark:bg-zinc-800 dark:text-zinc-50 dark:ring-white/20"
                              : "border-zinc-200 bg-zinc-50 text-zinc-500 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                          }`}
                        >
                          <span className="font-mono text-[10px] mr-1.5 opacity-60 tabular-nums">
                            #{msg.seq_num}
                          </span>
                          {showSourceBadges && (
                            <span className="font-mono text-[10px] mr-1.5 text-zinc-400">
                              [{msg.source_label}]
                            </span>
                          )}
                          {renderHighlightedText(msg.body, searchTerms)}
                        </button>
                      </div>
                    ) : (
                      <div
                        key={msg.id}
                        id={`msg-row-${msg.id}`}
                        className={`msg-row scroll-mt-14 flex items-start gap-2 ${
                          msg.is_custodian ? "justify-end" : "justify-start"
                        }`}
                      >
                        <article
                          key={isActiveMatch ? `${msg.id}-${flashNonce}` : msg.id}
                          onClick={(e) => onSelectMessage(msg, e.shiftKey)}
                          className={`group relative max-w-[84%] sm:max-w-[74%] rounded-xl px-3.5 py-2.5 border cursor-pointer transition-[border-color,background-color,box-shadow] duration-150 ${
                            msg.is_custodian
                              ? "bg-zinc-100 border-zinc-300/90 dark:bg-zinc-800 dark:border-zinc-700"
                              : "bg-white border-zinc-200 shadow-sm dark:bg-[#111113] dark:border-zinc-800"
                          } ${
                            isChecked
                              ? "ring-2 ring-emerald-600/80 border-emerald-600/70 dark:ring-emerald-400/80"
                              : isSelected
                                ? "ring-2 ring-zinc-950 dark:ring-white"
                                : "hover:border-zinc-400 dark:hover:border-zinc-600"
                          } ${isActiveMatch ? "flash-match" : ""}`}
                        >
                          {/* Header */}
                          <div className="flex items-center justify-between gap-3 mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button
                                type="button"
                                aria-label={`Select message ${msg.seq_num}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleCheckMessage(msg, e.shiftKey);
                                }}
                                className={`w-4 h-4 rounded border inline-flex items-center justify-center shrink-0 transition-opacity ${
                                  isChecked
                                    ? "border-emerald-600 bg-emerald-600 text-white opacity-100"
                                    : checkedMessageIds.length > 0
                                      ? "border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-900 opacity-100"
                                      : "border-zinc-300 bg-white dark:border-zinc-600 dark:bg-zinc-900 opacity-0 group-hover:opacity-100"
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3" />}
                              </button>

                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${getParticipantDotColor(
                                  msg.sender
                                )}`}
                              />
                              <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                                {renderHighlightedText(msg.sender, searchTerms)}
                              </span>
                              {msg.is_custodian && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
                                  Custodian
                                </span>
                              )}
                              {showSourceBadges && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-zinc-200 bg-white/80 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 truncate max-w-[140px]">
                                  {msg.source_label}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-400 shrink-0">
                              {showContextAction && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onViewInContext(msg);
                                  }}
                                  className="font-sans px-1.5 py-0.5 rounded border border-zinc-200 bg-white text-[10px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                                >
                                  Context
                                </button>
                              )}
                              <span>#{msg.seq_num}</span>
                              <span>·</span>
                              <span>
                                {formatTimeOnly(displayIso)}{" "}
                                {timeDisplayMode === "utc" ? "UTC" : ""}
                              </span>
                            </div>
                          </div>

                          {/* Reply reference */}
                          {msg.reply_to_seq && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToMsg(msg.evidence_source_id, msg.reply_to_seq!);
                              }}
                              className="mb-1.5 inline-flex items-center gap-1 text-[11px] text-zinc-600 hover:underline dark:text-zinc-300"
                            >
                              <CornerDownRight className="w-3 h-3" />
                              <span>Replying to #{msg.reply_to_seq}</span>
                            </button>
                          )}

                          {/* Body */}
                          {msg.body && (
                            <div className="text-[13px] leading-relaxed text-zinc-900 dark:text-zinc-100 whitespace-pre-wrap break-words">
                              {renderHighlightedText(msg.body, searchTerms)}
                            </div>
                          )}

                          {/* Image Preview */}
                          {isImg && mediaUrl && (
                            <div className="mt-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectMessage(msg);
                                  onOpenPreview(msg);
                                }}
                                className="relative group/img block rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700 focus:outline-none"
                              >
                                <img
                                  src={mediaUrl}
                                  alt={msg.attachment_name ?? "Attachment"}
                                  className="max-h-60 w-auto object-contain bg-zinc-50 dark:bg-zinc-900"
                                />
                                <div className="absolute inset-0 bg-zinc-950/0 group-hover/img:bg-zinc-950/25 flex items-center justify-center transition-colors duration-150">
                                  <span className="opacity-0 group-hover/img:opacity-100 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-950/85 text-white text-[11px] font-medium transition-opacity duration-150">
                                    <ZoomIn className="w-3.5 h-3.5" />
                                    Inspect Image
                                  </span>
                                </div>
                              </button>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-mono text-zinc-400">
                                <span>
                                  {msg.attachment_name} · {formatBytes(msg.attachment_size_bytes)}
                                </span>
                                {msg.ocr_text && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    <ScanText className="w-2.5 h-2.5" />
                                    OCR Extracted
                                  </span>
                                )}
                              </div>
                              {msg.ocr_text && (
                                <div className="mt-1 rounded border border-zinc-200 bg-zinc-50/80 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 line-clamp-2">
                                  {renderHighlightedText(
                                    getOcrPreviewText(msg.ocr_text, searchTerms),
                                    searchTerms
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Audio Player + Voice Transcript */}
                          {isAudio && mediaUrl && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="mt-2 rounded-lg border border-zinc-200 bg-white p-2.5 dark:border-zinc-700 dark:bg-zinc-900"
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-800 dark:text-zinc-200 truncate">
                                  <Volume2 className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300 shrink-0" />
                                  <span className="truncate font-mono">{msg.attachment_name}</span>
                                </span>
                                <span className="text-[10px] font-mono tabular-nums text-zinc-400 shrink-0">
                                  {formatBytes(msg.attachment_size_bytes)}
                                </span>
                              </div>
                              <audio controls preload="metadata" src={mediaUrl} className="w-full h-8" />
                              {(msg.transcript || msg.transcript_en) && (
                                <div className="mt-2 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200">
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                                      <span>Voice Transcript</span>
                                      {hasTranslation && (
                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-zinc-900 text-white font-mono text-[9px] dark:bg-zinc-100 dark:text-zinc-950">
                                          <Languages className="w-2.5 h-2.5" />
                                          {msg.detected_language?.toUpperCase()} -&gt; EN
                                        </span>
                                      )}
                                    </span>
                                    {hasTranslation && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setOriginalVoiceIds((prev) => ({
                                            ...prev,
                                            [msg.id]: !prev[msg.id],
                                          }))
                                        }
                                        className="text-[10px] font-medium underline text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                                      >
                                        {showingOriginal ? "Show English" : "Show Original"}
                                      </button>
                                    )}
                                  </div>
                                  <p className="italic leading-relaxed">
                                    {renderHighlightedText(
                                      hasTranslation && !showingOriginal
                                        ? msg.transcript_en || msg.transcript || ""
                                        : msg.transcript || msg.transcript_en || "",
                                      searchTerms
                                    )}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Universal Preview Card for PDF, DOCX, XLSX, Video & Binary */}
                          {!isImg &&
                            !isAudio &&
                            !msg.attachment_missing &&
                            msg.attachment_name &&
                            mediaUrl && (
                              <div className="mt-2 space-y-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectMessage(msg);
                                    onOpenPreview(msg);
                                  }}
                                  className="w-full flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-800 hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800/70 transition-colors"
                                >
                                  <AttIcon className="w-4 h-4 text-zinc-600 dark:text-zinc-400 shrink-0" />
                                  <span className="font-mono truncate">{msg.attachment_name}</span>
                                  <span className="ml-auto inline-flex items-center gap-2 shrink-0">
                                    <span className="text-[10px] font-mono text-zinc-400">
                                      {formatBytes(msg.attachment_size_bytes)}
                                    </span>
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-medium dark:bg-zinc-100 dark:text-zinc-950">
                                      <Eye className="w-2.5 h-2.5" />
                                      Preview
                                    </span>
                                  </span>
                                </button>
                                {msg.ocr_text && (
                                  <div className="rounded border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 line-clamp-2">
                                    <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400 mr-1.5">
                                      [Extracted]
                                    </span>
                                    {renderHighlightedText(
                                      getOcrPreviewText(msg.ocr_text, searchTerms),
                                      searchTerms
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                          {/* Missing Attachment Callout */}
                          {msg.attachment_missing && (
                            <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] font-medium text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-200">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span>
                                MISSING MEDIA:{" "}
                                <code className="font-mono">{msg.attachment_name}</code> — Recorded
                                in Exceptions Center
                              </span>
                            </div>
                          )}

                          {/* Tags & Notes footer */}
                          {(msg.tags.length > 0 || msg.notes.trim().length > 0) && (
                            <div className="mt-2 pt-1.5 border-t border-zinc-200/80 dark:border-zinc-700/80 flex flex-wrap items-center gap-1.5">
                              {msg.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${getTagBadgeClass(
                                    tag,
                                    activeCase.coding_groups
                                  )}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${getTagDotClass(
                                      tag,
                                      activeCase.coding_groups
                                    )}`}
                                  />
                                  {tag}
                                </span>
                              ))}
                              {msg.notes.trim() && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-zinc-500 dark:text-zinc-400 ml-auto">
                                  <StickyNote className="w-3 h-3" />
                                  <span className="truncate max-w-[180px]">
                                    {renderHighlightedText(msg.notes, searchTerms)}
                                  </span>
                                </span>
                              )}
                            </div>
                          )}
                        </article>
                      </div>
                    );
                  })}
                </section>
              ))}
            </motion.div>
          )}
        </div>
      </div>

      {/* Floating Monochrome Bulk Coding Action Bar */}
      <AnimatePresence>
        {checkedMessageIds.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={VIEW_CROSSFADE_TRANSITION}
            className="sticky bottom-4 z-30 mx-auto max-w-3xl rounded-xl border border-zinc-300 bg-zinc-950/95 px-3.5 py-2.5 text-white shadow-2xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 flex flex-wrap items-center justify-between gap-2.5"
          >
            <div className="flex items-center gap-2 text-xs">
              <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-semibold tabular-nums">
                {checkedMessageIds.length} selected
              </span>
              <button
                type="button"
                onClick={() => onSelectAllChecked(filteredMessages.map((m) => m.id))}
                className="text-[11px] text-zinc-300 hover:text-white underline ml-1"
              >
                All ({filteredMessages.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {quickBulkTags.map((t) => (
                <button
                  key={t.label}
                  type="button"
                  onClick={() => onBulkApplyTag(t.label)}
                  className="h-7 px-2.5 rounded-md text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 inline-flex items-center gap-1.5"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      TAG_COLOR_DOT[t.color] ?? TAG_COLOR_DOT.zinc
                    }`}
                  />
                  <span>+ {t.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onBulkExportSelected}
                className="h-7 px-2.5 rounded-md text-[11px] font-medium bg-white text-zinc-950 hover:bg-zinc-200 inline-flex items-center gap-1"
              >
                <Download className="w-3 h-3" />
                Export
              </button>
              <button
                type="button"
                onClick={onClearChecked}
                aria-label="Clear bulk selection"
                className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
