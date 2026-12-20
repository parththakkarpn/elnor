import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bot,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Download,
  HelpCircle,
  Loader2,
  MessageSquareText,
  Moon,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Square,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import type {
  AiStatusResponse,
  CaseSummary,
  IndexingStatusResponse,
  OcrLangPack,
  ReindexPayload,
} from "../types";
import { EASE_OUT, FAST } from "../utils/motion";
import { formatEta, normalizeActivePercent } from "../utils/progress";
import { ProgressBar } from "./ProgressBar";

export type WorkspaceView = "review" | "brief" | "ai";

interface TopBarProps {
  activeCase: CaseSummary | null;
  activeView: WorkspaceView;
  onChangeView: (view: WorkspaceView) => void;
  aiEnabled: boolean;
  aiStatus: AiStatusResponse | null;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  searchInputRef: RefObject<HTMLInputElement>;
  matchCount: number;
  activeMatchIdx: number;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenManifest: () => void;
  onOpenExceptions: () => void;
  onOpenShortcuts: () => void;
  onOpenExport: () => void;
  indexingStatus: IndexingStatusResponse | null;
  ocrLangPack: OcrLangPack;
  onChangeOcrLangPack: (pack: OcrLangPack) => void;
  deepVisionOcr: boolean;
  onChangeDeepVisionOcr: (val: boolean) => void;
  whisperModel: "medium" | "small" | "large-v3" | "base";
  onChangeWhisperModel: (model: "medium" | "small" | "large-v3" | "base") => void;
  translateToEnglish: boolean;
  onChangeTranslateToEnglish: (val: boolean) => void;
  onReindexMedia: (payload: ReindexPayload) => void;
  onCancelIndexing: () => void;
}

export function TopBar({
  activeCase,
  activeView,
  onChangeView,
  aiEnabled,
  aiStatus,
  searchQuery,
  onSearchChange,
  searchInputRef,
  matchCount,
  activeMatchIdx,
  onPrevMatch,
  onNextMatch,
  sidebarOpen,
  onToggleSidebar,
  inspectorOpen,
  onToggleInspector,
  darkMode,
  onToggleDarkMode,
  onOpenManifest,
  onOpenExceptions,
  onOpenShortcuts,
  onOpenExport,
  indexingStatus,
  ocrLangPack,
  onChangeOcrLangPack,
  deepVisionOcr,
  onChangeDeepVisionOcr,
  whisperModel,
  onChangeWhisperModel,
  translateToEnglish,
  onChangeTranslateToEnglish,
  onReindexMedia,
  onCancelIndexing,
}: TopBarProps) {
  const isMacDesktop = Boolean(window.elnorDesktop?.isMac);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, []);

  const isIndexing = indexingStatus?.overall_status === "indexing";
  const isCancelled = indexingStatus?.overall_status === "cancelled";
  const hasNotice =
    indexingStatus?.overall_status === "warning" ||
    indexingStatus?.overall_status === "error";
  const aiBusy =
    aiStatus?.status === "downloading" || aiStatus?.status === "running";
  const excCount = activeCase?.total_exceptions ?? 0;

  const overallPct = normalizeActivePercent(
    indexingStatus?.overall_percent ?? 0,
    isIndexing
  );
  const etaShort = isIndexing
    ? indexingStatus?.eta_seconds != null
      ? formatEta(indexingStatus.eta_seconds).replace(" left", "")
      : "…"
    : "";

  const pillLabel = isIndexing
    ? `Indexing ${overallPct}% · ${etaShort}`
    : isCancelled
      ? "Indexing Cancelled"
      : hasNotice
        ? "Indexing Notice"
        : "Media Indexed";

  const embTotal = indexingStatus?.embeddings_total ?? 0;
  const embIndexed = indexingStatus?.embeddings_indexed ?? 0;
  const embPct = embTotal > 0 ? Math.min(100, Math.round((embIndexed / embTotal) * 100)) : isIndexing ? 0 : 100;

  return (
    <header
      className={`app-drag h-14 shrink-0 border-b border-zinc-200 bg-white pr-3 flex items-center justify-between gap-2 dark:border-zinc-800 dark:bg-zinc-950 transition-colors duration-150 ${
        isMacDesktop ? "pl-20" : "pl-3"
      }`}
    >
      {/* Left: Brand Logo & 3-View Workspace Switcher */}
      <div className="app-no-drag flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-50 dark:hover:bg-zinc-800 transition-colors duration-150"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <img
            src="./elnor-logo.svg"
            alt="Elnor"
            className="w-7 h-7 rounded-md shrink-0 ring-1 ring-zinc-300/80 dark:ring-white/20"
          />
          <span className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Elnor
          </span>
        </div>

        {activeCase && (
          <div className="hidden md:flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 ml-1.5 dark:border-zinc-800 dark:bg-zinc-900">
            {(
              [
                { id: "review", label: "Review", icon: MessageSquareText },
                { id: "brief", label: "Brief & Docs", fullLabel: "Brief & Docs", icon: Briefcase },
                { id: "ai", label: "AI Review", icon: Bot },
              ] as const
            ).map((tab) => {
              const active = activeView === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-label={tab.label}
                  onClick={() => onChangeView(tab.id)}
                  className={`relative px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    active
                      ? "text-zinc-950 dark:text-zinc-50"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="workspaceTabPill"
                      transition={{ duration: FAST, ease: EASE_OUT }}
                      className="absolute inset-0 rounded-md bg-white shadow-sm border border-zinc-200/80 dark:bg-zinc-800 dark:border-zinc-700"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                  <span className="relative z-10">{tab.label}</span>
                  {tab.id === "ai" && aiEnabled && (
                    <span
                      className={`relative z-10 w-1.5 h-1.5 rounded-full ${
                        aiBusy ? "bg-amber-500 animate-pulse" : "bg-emerald-500"
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Center: Global Search */}
      <div className="app-no-drag flex-1 min-w-[200px] max-w-md flex items-center gap-1.5">
        <div
          className={`flex-1 h-8 px-2.5 rounded-md border flex items-center gap-1.5 transition-[border-color,box-shadow] duration-150 ${
            !activeCase
              ? "opacity-50 border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900"
              : "border-zinc-200 bg-zinc-50 focus-within:ring-2 focus-within:ring-zinc-950/15 focus-within:border-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:focus-within:ring-white/20 dark:focus-within:border-white"
          }`}
        >
          <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0 pointer-events-none" />
          <input
            id="global-search-input"
            name="global-search"
            aria-label="Search messages, OCR & audio"
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            disabled={!activeCase}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              activeCase ? "Search messages, OCR & audio…" : "Create or load a case…"
            }
            className="flex-1 min-w-[100px] bg-transparent text-xs text-zinc-950 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {searchQuery ? (
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {matchCount > 0 ? `${activeMatchIdx + 1}/${matchCount}` : "0/0"}
              </span>
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
                className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <kbd className="hidden sm:inline-block shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded border border-zinc-200 bg-white text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-500">
              ⌘K
            </kbd>
          )}
        </div>

        {searchQuery && (
          <div className="flex items-center border border-zinc-200 dark:border-zinc-800 rounded-md overflow-hidden shrink-0 bg-white dark:bg-zinc-900">
            <button
              type="button"
              onClick={onPrevMatch}
              disabled={matchCount === 0}
              aria-label="Previous match"
              className="p-1.5 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-800" />
            <button
              type="button"
              onClick={onNextMatch}
              disabled={matchCount === 0}
              aria-label="Next match"
              className="p-1.5 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Right: Indexing Progress Pill + Integrity + Exceptions + Theme + Shortcuts + Inspector + Export */}
      <div ref={popoverRef} className="app-no-drag flex items-center gap-1.5 shrink-0">
        {activeCase && (
          <>
            <div className="relative">
              <button
                type="button"
                aria-label="Media indexing status and settings"
                onClick={() => setPopoverOpen((v) => !v)}
                className="relative overflow-hidden inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors"
              >
                {isIndexing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-900 dark:text-zinc-100 shrink-0" />
                ) : hasNotice || isCancelled ? (
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                )}
                <span className="hidden lg:inline tabular-nums whitespace-nowrap">
                  {pillLabel}
                </span>
                <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
                {isIndexing && (
                  <span
                    className="absolute left-0 bottom-0 h-[2px] bg-zinc-950 dark:bg-white transition-[width] duration-300 ease-out"
                    style={{ width: `${overallPct}%` }}
                  />
                )}
              </button>

              <AnimatePresence>
                {popoverOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: FAST, ease: EASE_OUT }}
                    className="absolute right-0 mt-1.5 w-84 sm:w-[350px] rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xl z-50 space-y-3 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 block">
                          Evidence Indexing
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                          {isIndexing
                            ? `${indexingStatus?.stage_label || "Processing"} · ${overallPct}% · ${formatEta(
                                indexingStatus?.eta_seconds
                              )}`
                            : isCancelled
                              ? "Cancelled by investigator"
                              : "Ready · 100% indexed"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowSettings((s) => !s)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100 shrink-0"
                      >
                        <Settings2 className="w-3 h-3" />
                        {showSettings ? "Hide Settings" : "Settings"}
                      </button>
                    </div>

                    {isIndexing && (
                      <ProgressBar value={overallPct} active heightClass="h-1.5" />
                    )}

                    {/* 3 Stage Progress Cards */}
                    <div className="space-y-2 text-[11px]">
                      <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                        <div className="flex items-center justify-between font-medium text-zinc-900 dark:text-zinc-100">
                          <span>Image &amp; PDF OCR</span>
                          <span className="font-mono text-zinc-500 tabular-nums">
                            {indexingStatus?.ocr.completed ?? 0}/{indexingStatus?.ocr.total ?? 0}
                          </span>
                        </div>
                        <ProgressBar
                          value={indexingStatus?.ocr.percent ?? (isIndexing ? 0 : 100)}
                          active={indexingStatus?.ocr.status === "running"}
                        />
                        <div className="text-[10px] text-zinc-500 flex justify-between gap-2">
                          <span className="capitalize">{indexingStatus?.ocr.status ?? "idle"}</span>
                          {indexingStatus?.ocr.current_file && (
                            <span className="font-mono truncate max-w-[170px]">
                              {indexingStatus.ocr.current_file}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                        <div className="flex items-center justify-between font-medium text-zinc-900 dark:text-zinc-100">
                          <span>Voice Transcription</span>
                          <span className="font-mono text-zinc-500 tabular-nums">
                            {indexingStatus?.audio.completed ?? 0}/{indexingStatus?.audio.total ?? 0}
                          </span>
                        </div>
                        <ProgressBar
                          value={indexingStatus?.audio.percent ?? (isIndexing ? 0 : 100)}
                          active={
                            indexingStatus?.audio.status === "running" ||
                            indexingStatus?.audio.status === "downloading_model"
                          }
                        />
                        <div className="text-[10px] text-zinc-500 flex justify-between gap-2">
                          <span className="capitalize">
                            {indexingStatus?.audio.status === "downloading_model"
                              ? "Preparing speech model…"
                              : indexingStatus?.audio.status ?? "idle"}
                          </span>
                          {indexingStatus?.audio.current_file && (
                            <span className="font-mono truncate max-w-[170px]">
                              {indexingStatus.audio.current_file}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                        <div className="flex items-center justify-between font-medium text-zinc-900 dark:text-zinc-100">
                          <span>Semantic Index</span>
                          <span className="font-mono text-zinc-500 tabular-nums">
                            {embIndexed}/{embTotal}
                          </span>
                        </div>
                        <ProgressBar
                          value={embPct}
                          active={indexingStatus?.active_stage === "embeddings"}
                        />
                      </div>
                    </div>

                    {indexingStatus?.notice && (
                      <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
                        {indexingStatus.notice}
                      </div>
                    )}

                    {/* Settings */}
                    {showSettings && (
                      <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
                        <div className="space-y-1">
                          <label
                            htmlFor="ocr-lang-pack-select"
                            className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                          >
                            OCR Language Pack
                          </label>
                          <select
                            id="ocr-lang-pack-select"
                            value={ocrLangPack}
                            onChange={(e) =>
                              onChangeOcrLangPack(e.target.value as OcrLangPack)
                            }
                            className="w-full h-8 px-2 text-xs rounded-md border border-zinc-200 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                          >
                            <option value="auto">Auto / English + Latin</option>
                            <option value="hindi">Hindi / Devanagari + EN</option>
                            <option value="arabic">Arabic + English</option>
                            <option value="cjk">CJK + English</option>
                          </select>
                        </div>

                        <label className="flex items-start gap-2 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={deepVisionOcr}
                            onChange={(e) => onChangeDeepVisionOcr(e.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-zinc-300"
                          />
                          <span>Enhanced fallback for low-confidence scans</span>
                        </label>

                        <div className="space-y-1">
                          <label
                            htmlFor="whisper-model-select"
                            className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                          >
                            Speech Model Tier
                          </label>
                          <select
                            id="whisper-model-select"
                            value={whisperModel}
                            onChange={(e) =>
                              onChangeWhisperModel(
                                e.target.value as "medium" | "small" | "large-v3" | "base"
                              )
                            }
                            className="w-full h-8 px-2 text-xs rounded-md border border-zinc-200 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                          >
                            <option value="medium">Medium (Recommended · Hindi + EN)</option>
                            <option value="small">Small (Faster)</option>
                            <option value="large-v3">Large (Highest Accuracy)</option>
                            <option value="base">Base (Fast English)</option>
                          </select>
                        </div>

                        <label className="flex items-start gap-2 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={translateToEnglish}
                            onChange={(e) => onChangeTranslateToEnglish(e.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-zinc-300"
                          />
                          <span>
                            Translate non-English speech to searchable English
                          </span>
                        </label>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      {isIndexing ? (
                        <button
                          type="button"
                          onClick={onCancelIndexing}
                          className="w-full h-8 rounded-md text-xs font-medium border border-zinc-300 bg-zinc-50 text-zinc-900 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 inline-flex items-center justify-center gap-1.5"
                        >
                          <Square className="w-3 h-3" />
                          <span>Cancel Indexing</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onReindexMedia({
                              lang_pack: ocrLangPack,
                              deep_vision_ocr: deepVisionOcr,
                              whisper_model: whisperModel,
                              translate_to_english: translateToEnglish,
                              run_ocr: true,
                              run_audio: true,
                              run_embeddings: true,
                            });
                          }}
                          className="w-full h-8 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 inline-flex items-center justify-center gap-1.5"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Reindex Media</span>
                        </button>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={onOpenManifest}
              title="SHA-256 Chain of Custody Manifest"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="hidden xl:inline">Integrity</span>
            </button>

            <button
              type="button"
              onClick={onOpenExceptions}
              title="Exceptions & Missing Media Log"
              className="inline-flex items-center gap-1.5 h-8 px-2 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 shrink-0 ${
                  excCount > 0 ? "text-amber-500" : "text-zinc-400"
                }`}
              />
              <span className="tabular-nums">{excCount}</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-50 dark:hover:bg-zinc-800"
        >
          <HelpCircle className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label="Toggle color theme"
          title={darkMode ? "Switch to Light mode" : "Switch to Dark mode"}
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-50 dark:hover:bg-zinc-800"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onToggleInspector}
          aria-label={inspectorOpen ? "Collapse inspector" : "Open inspector"}
          title={inspectorOpen ? "Collapse inspector" : "Open inspector"}
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-50 dark:hover:bg-zinc-800"
        >
          <PanelRight className="w-4 h-4" />
        </button>

        {activeCase && (
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 shadow-sm shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export</span>
          </motion.button>
        )}
      </div>
    </header>
  );
}
