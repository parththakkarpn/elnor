import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileWarning,
  Hash,
  Keyboard,
  Languages,
  Quote,
  ScanText,
  SlidersHorizontal,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { CodingGroupSchema, MessageItem } from "../types";
import {
  formatBytes,
  formatCourtCitation,
  formatDateTimeReadable,
  TAG_COLOR_ACTIVE_CLASSES,
  TAG_COLOR_DOT,
} from "../utils/format";
import { FAST, EASE_OUT } from "../utils/motion";

interface InspectorDrawerProps {
  open: boolean;
  width: number;
  isResizing: boolean;
  message: MessageItem | null;
  codingGroups: CodingGroupSchema[];
  timezone: string;
  notesRef: RefObject<HTMLTextAreaElement>;
  citationCopiedExternally?: boolean;
  onClose: () => void;
  onOpenCodingModal: () => void;
  onOpenShortcuts: () => void;
  onToggleTag: (message: MessageItem, tag: string) => void;
  onSaveNotes: (messageId: number, notes: string) => Promise<void>;
}

export function InspectorDrawer({
  open,
  width,
  message,
  codingGroups,
  timezone,
  notesRef,
  citationCopiedExternally = false,
  onClose,
  onOpenCodingModal,
  onOpenShortcuts,
  onToggleTag,
  onSaveNotes,
}: InspectorDrawerProps) {
  const [inspectorTab, setInspectorTab] = useState<"details" | "ocr">("details");
  const [draftNotes, setDraftNotes] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [showRaw, setShowRaw] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const savedFadeRef = useRef<number | null>(null);
  const activeMsgIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (savedFadeRef.current) {
      window.clearTimeout(savedFadeRef.current);
      savedFadeRef.current = null;
    }
    activeMsgIdRef.current = message?.id ?? null;
    setDraftNotes(message?.notes ?? "");
    setSaveState("idle");
    setCopiedKey(null);
  }, [message?.id, message?.notes]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (savedFadeRef.current) window.clearTimeout(savedFadeRef.current);
    };
  }, []);

  const markSaved = () => {
    setSaveState("saved");
    if (savedFadeRef.current) window.clearTimeout(savedFadeRef.current);
    savedFadeRef.current = window.setTimeout(() => {
      setSaveState("idle");
    }, 2200);
  };

  const triggerAutoSave = (msgId: number, nextText: string) => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (savedFadeRef.current) window.clearTimeout(savedFadeRef.current);
    setSaveState("saving");
    timerRef.current = window.setTimeout(async () => {
      if (activeMsgIdRef.current !== msgId) return;
      await onSaveNotes(msgId, nextText);
      if (activeMsgIdRef.current === msgId) {
        markSaved();
      }
    }, 350);
  };

  const flushSave = async () => {
    if (!message) return;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (draftNotes !== message.notes) {
      setSaveState("saving");
      await onSaveNotes(message.id, draftNotes);
      markSaved();
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      /* ignore */
    }
  };

  if (!open) return null;

  const citationCopied = copiedKey === "citation" || citationCopiedExternally;

  return (
    <aside
      style={{ width }}
      className="shrink-0 border-l border-zinc-200 bg-zinc-50/60 dark:border-zinc-800 dark:bg-[#111113] flex flex-col overflow-hidden"
    >
      <div className="flex-1 flex flex-col overflow-y-auto">
        {!message ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="w-10 h-10 rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400 flex items-center justify-center mb-3 border border-zinc-200 dark:border-zinc-800">
              <Tag className="w-4 h-4" />
            </div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Evidence Coding &amp; Inspector
            </p>
            <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-[230px]">
              Select any message to code, inspect metadata, or review extracted text.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenShortcuts}
                className="h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 inline-flex items-center gap-1.5"
              >
                <Keyboard className="w-3.5 h-3.5" />
                Shortcuts (?)
              </button>
              <button
                type="button"
                onClick={onOpenCodingModal}
                className="h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 inline-flex items-center gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Coding
              </button>
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={message.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: FAST, ease: EASE_OUT }}
              className="flex flex-col flex-1"
            >
              {/* Header */}
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 font-mono tabular-nums">
                        Message #{message.seq_num}
                      </h2>
                      {message.is_system && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                          System
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {message.sender}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy("citation", formatCourtCitation(message, timezone))
                      }
                      title="Copy Court Citation (C)"
                      className="h-7 px-2 rounded-md border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-medium text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 inline-flex items-center gap-1 transition-colors"
                    >
                      {citationCopied ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Quote className="w-3 h-3" />
                          <span>Copy Citation</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      aria-label="Close inspector"
                      className="p-1 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Tabs: Coding & Details vs OCR & Transcript */}
                <div className="grid grid-cols-2 rounded-md border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => setInspectorTab("details")}
                    className={`h-7 text-[11px] font-medium rounded transition-colors ${
                      inspectorTab === "details"
                        ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                        : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
                    }`}
                  >
                    Coding &amp; Details
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab("ocr")}
                    className={`h-7 text-[11px] font-medium rounded inline-flex items-center justify-center gap-1 transition-colors ${
                      inspectorTab === "ocr"
                        ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                        : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
                    }`}
                  >
                    <span>OCR &amp; Transcript</span>
                    {(message.ocr_text || message.transcript) && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    )}
                  </button>
                </div>
              </div>

              {inspectorTab === "details" ? (
                <div className="p-4 space-y-5 flex-1">
                  {/* Dynamic Coding Layout */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5" />
                        Coding Layout
                      </span>
                      <button
                        type="button"
                        onClick={onOpenCodingModal}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        Customize Coding
                      </button>
                    </div>

                    {codingGroups.map((grp) => (
                      <div
                        key={grp.id}
                        className="rounded-lg border border-zinc-200 bg-white p-2.5 space-y-2 dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                            {grp.group_name}
                          </span>
                          <span className="font-mono text-zinc-400">
                            {grp.selection_mode === "single"
                              ? "Single-select"
                              : "Multi-select"}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {grp.tags.map((tagDef) => {
                            const active = message.tags.includes(tagDef.label);
                            return (
                              <button
                                key={tagDef.id}
                                type="button"
                                onClick={() => onToggleTag(message, tagDef.label)}
                                className={`h-7 px-2.5 rounded-md text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors duration-150 ${
                                  active
                                    ? TAG_COLOR_ACTIVE_CLASSES[tagDef.color] ??
                                      TAG_COLOR_ACTIVE_CLASSES.zinc
                                    : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                }`}
                              >
                                {!active && (
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      TAG_COLOR_DOT[tagDef.color] ?? TAG_COLOR_DOT.zinc
                                    }`}
                                  />
                                )}
                                <span>{tagDef.label}</span>
                                {tagDef.shortcut && (
                                  <kbd className="text-[9px] font-mono opacity-70 px-1 rounded border border-current/25">
                                    {tagDef.shortcut}
                                  </kbd>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Reviewer Notes */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="reviewer-notes-textarea"
                        className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500"
                      >
                        Reviewer Notes (N)
                      </label>
                      <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                        {saveState === "saving"
                          ? "Saving…"
                          : saveState === "saved"
                            ? "Saved"
                            : "Auto-saves"}
                      </span>
                    </div>
                    <textarea
                      id="reviewer-notes-textarea"
                      ref={notesRef}
                      rows={4}
                      value={draftNotes}
                      onChange={(e) => {
                        const next = e.target.value;
                        setDraftNotes(next);
                        triggerAutoSave(message.id, next);
                      }}
                      onBlur={flushSave}
                      placeholder="Add forensic commentary, BSA s.63 or FRE 902(14) relevance notes…"
                      className="w-full rounded-md border border-zinc-200 bg-white p-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-950/15 focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:ring-white/20"
                    />
                  </div>

                  {/* Forensic Metadata Card */}
                  <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <div className="flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300" />
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        Forensic Metadata
                      </span>
                    </div>

                    <dl className="space-y-2 text-[11px]">
                      <div>
                        <dt className="text-zinc-400 dark:text-zinc-500">Chat Source</dt>
                        <dd className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                          {message.source_label || "—"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between">
                        <dt className="text-zinc-400 dark:text-zinc-500">Device Custodian</dt>
                        <dd className="font-medium text-zinc-800 dark:text-zinc-200">
                          {message.custodian_name || "Unassigned"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-zinc-400 dark:text-zinc-500">Local ({timezone})</dt>
                        <dd className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200 mt-0.5">
                          {formatDateTimeReadable(message.timestamp_local)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-zinc-400 dark:text-zinc-500">UTC (ISO-8601)</dt>
                        <dd className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200 mt-0.5">
                          {message.timestamp_utc}
                        </dd>
                      </div>
                    </dl>

                    {message.attachment_name && (
                      <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate font-mono">
                            {message.attachment_name}
                          </span>
                          <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                            {formatBytes(message.attachment_size_bytes)}
                          </span>
                        </div>
                        {message.attachment_missing ? (
                          <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                            <FileWarning className="w-3.5 h-3.5 shrink-0" />
                            <span>Attachment missing from source ZIP</span>
                          </div>
                        ) : (
                          message.attachment_sha256 && (
                            <div>
                              <div className="flex items-center justify-between text-[10px] text-zinc-400 dark:text-zinc-500 mb-1">
                                <span>SHA-256 Digest</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopy("sha", message.attachment_sha256!)
                                  }
                                  className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
                                >
                                  {copiedKey === "sha" ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-500" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      Copy
                                    </>
                                  )}
                                </button>
                              </div>
                              <code className="block break-all rounded bg-zinc-50 border border-zinc-200 p-1.5 text-[10px] font-mono text-zinc-700 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300">
                                {message.attachment_sha256}
                              </code>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  {/* Raw Source Line */}
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-white dark:bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => setShowRaw((v) => !v)}
                      className="w-full px-3 py-2 bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800/70 flex items-center justify-between text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      <span>Raw Source Line</span>
                      {showRaw ? (
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                      )}
                    </button>
                    {showRaw && (
                      <pre className="p-2.5 text-[10px] font-mono leading-relaxed text-zinc-600 bg-white dark:bg-zinc-950 dark:text-zinc-300 overflow-x-auto whitespace-pre-wrap break-words border-t border-zinc-200 dark:border-zinc-800">
                        {message.raw_line}
                      </pre>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 space-y-4 flex-1">
                  {/* Extracted Text / OCR Section */}
                  <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2 dark:border-zinc-800 dark:bg-zinc-950">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                        <ScanText className="w-3.5 h-3.5" />
                        Extracted Text / OCR
                      </span>
                      {message.ocr_text && (
                        <button
                          type="button"
                          onClick={() => handleCopy("ocr", message.ocr_text!)}
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-600 hover:text-zinc-950 dark:text-zinc-300"
                        >
                          {copiedKey === "ocr" ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy Text
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    {message.ocr_text ? (
                      <pre className="text-xs font-mono whitespace-pre-wrap break-words leading-relaxed text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-900 rounded p-2.5 border border-zinc-200 dark:border-zinc-800">
                        {message.ocr_text}
                      </pre>
                    ) : (
                      <p className="text-[11px] text-zinc-400">
                        No text extracted from this attachment yet.
                      </p>
                    )}
                  </div>

                  {/* Voice Note Section */}
                  <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                        <Languages className="w-3.5 h-3.5" />
                        Voice Transcript &amp; Translation
                      </span>
                      {message.detected_language && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-white font-mono text-[10px] uppercase dark:bg-zinc-100 dark:text-zinc-950">
                          Lang: {message.detected_language}
                        </span>
                      )}
                    </div>

                    {message.transcript_en && (
                      <div>
                        <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
                          <span>English Translation</span>
                          <button
                            type="button"
                            onClick={() => handleCopy("tx_en", message.transcript_en!)}
                            className="inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-300"
                          >
                            {copiedKey === "tx_en" ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <p className="text-xs leading-relaxed text-zinc-900 dark:text-zinc-100 bg-zinc-50 dark:bg-zinc-900 rounded p-2.5 border border-zinc-200 dark:border-zinc-800">
                          {message.transcript_en}
                        </p>
                      </div>
                    )}

                    {message.transcript ? (
                      <div>
                        <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
                          <span>Original Transcript</span>
                          <button
                            type="button"
                            onClick={() => handleCopy("tx_orig", message.transcript!)}
                            className="inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-300"
                          >
                            {copiedKey === "tx_orig" ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <p className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200 bg-zinc-50 dark:bg-zinc-900 rounded p-2.5 border border-zinc-200 dark:border-zinc-800">
                          {message.transcript}
                        </p>
                      </div>
                    ) : (
                      <p className="text-[11px] text-zinc-400">
                        No voice transcript recorded on this message.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </div>
    </aside>
  );
}
