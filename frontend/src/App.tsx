import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { AlertTriangle, CheckCircle2, FolderOpen, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  bulkTagMessages,
  cancelCaseIndexing,
  deleteCase,
  deleteCaseDocument,
  deleteCaseSource,
  deleteCustodian,
  getAiStatus,
  getCaseMessages,
  getIndexingStatus,
  listCases,
  loadDemoCase,
  patchMessage,
  reindexCaseMedia,
  updateCase,
} from "./api/client";
import { AiReviewView } from "./components/AiReviewView";
import { CaseDocsView } from "./components/CaseDocsView";
import { ChatCanvas, type ReturnContextBanner } from "./components/ChatCanvas";
import { CodingLayoutModal } from "./components/CodingLayoutModal";
import { ConfirmDeleteModal } from "./components/ConfirmDeleteModal";
import { EvidenceViewerModal } from "./components/EvidenceViewerModal";
import { ExceptionsModal } from "./components/ExceptionsModal";
import { ExportModal } from "./components/ExportModal";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { KeyboardShortcutsModal } from "./components/KeyboardShortcutsModal";
import { ManifestModal } from "./components/ManifestModal";
import { NewCaseModal } from "./components/NewCaseModal";
import { Sidebar } from "./components/Sidebar";
import { TopBar, type WorkspaceView } from "./components/TopBar";
import type {
  AiStatusResponse,
  CaseDocument,
  CaseSummary,
  CodingGroupSchema,
  Custodian,
  EvidenceSource,
  FilterState,
  IndexingStatusResponse,
  MessageItem,
  OcrLangPack,
  PreviewTarget,
  ReindexPayload,
  SavedSearch,
} from "./types";
import { applySchemaTagTransition, formatCourtCitation } from "./utils/format";
import { VIEW_CROSSFADE_TRANSITION } from "./utils/motion";
import type { DesktopDownloadInfo } from "./vite-env";

const EMPTY_FILTERS: FilterState = {
  q: "",
  sourceId: "",
  custodianId: "",
  sender: "",
  dateFrom: "",
  dateTo: "",
  mediaOnly: false,
  tag: "",
  hasException: false,
};

const DEFAULT_SIDEBAR_WIDTH = 272;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 440;

const DEFAULT_INSPECTOR_WIDTH = 340;
const MIN_INSPECTOR_WIDTH = 300;
const MAX_INSPECTOR_WIDTH = 580;

function readClampedWidth(key: string, fallback: number, min: number, max: number): number {
  const raw = Number(window.localStorage.getItem(key));
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(min, Math.min(max, raw));
}

type PendingDeleteAction =
  | { kind: "case"; id: string; label: string }
  | { kind: "custodian"; id: string; label: string }
  | { kind: "source"; id: string; label: string }
  | { kind: "document"; id: string; label: string };

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return window.localStorage.getItem("elnor_theme") === "dark";
  });
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>("review");
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [participants, setParticipants] = useState<string[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [timeDisplayMode, setTimeDisplayMode] = useState<"local" | "utc">("local");

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() =>
    readClampedWidth(
      "elnor_sidebar_width",
      DEFAULT_SIDEBAR_WIDTH,
      MIN_SIDEBAR_WIDTH,
      MAX_SIDEBAR_WIDTH
    )
  );
  const [inspectorWidth, setInspectorWidth] = useState<number>(() =>
    readClampedWidth(
      "elnor_inspector_width",
      DEFAULT_INSPECTOR_WIDTH,
      MIN_INSPECTOR_WIDTH,
      MAX_INSPECTOR_WIDTH
    )
  );
  const [resizingSide, setResizingSide] = useState<"sidebar" | "inspector" | null>(null);
  const resizeStartRef = useRef<{ x: number; startWidth: number }>({ x: 0, startWidth: 0 });

  const [selectedMessageId, setSelectedMessageId] = useState<number | null>(null);
  const [checkedMessageIds, setCheckedMessageIds] = useState<number[]>([]);
  const lastClickedCheckIdRef = useRef<number | null>(null);

  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>(() => {
    try {
      const raw = window.localStorage.getItem("elnor_saved_searches");
      return raw ? (JSON.parse(raw) as SavedSearch[]) : [];
    } catch {
      return [];
    }
  });

  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [flashNonce, setFlashNonce] = useState(0);

  const [loadingDemo, setLoadingDemo] = useState(false);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [completionToast, setCompletionToast] = useState<string | null>(null);
  const [downloadToast, setDownloadToast] = useState<DesktopDownloadInfo | null>(null);
  const [citationCopiedExternally, setCitationCopiedExternally] = useState(false);

  const [returnContext, setReturnContext] = useState<{
    label: string;
    prevFilters: FilterState;
    prevView: WorkspaceView;
  } | null>(null);

  const [pendingDelete, setPendingDelete] = useState<PendingDeleteAction | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [showNewCase, setShowNewCase] = useState(false);
  const [showCodingModal, setShowCodingModal] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [showManifest, setShowManifest] = useState(false);
  const [showExceptions, setShowExceptions] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showExport, setShowExport] = useState(false);

  const [whisperModel, setWhisperModel] = useState<"medium" | "small" | "large-v3" | "base">(
    "medium"
  );
  const [translateToEnglish, setTranslateToEnglish] = useState(true);
  const [ocrLangPack, setOcrLangPack] = useState<OcrLangPack>("auto");
  const [deepVisionOcr, setDeepVisionOcr] = useState(false);
  const [indexingStatus, setIndexingStatus] = useState<IndexingStatusResponse | null>(null);

  const [aiEnabled, setAiEnabled] = useState<boolean>(() => {
    return window.localStorage.getItem("elnor_ai_enabled") === "true";
  });
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  const activeCase = useMemo(
    () => cases.find((c) => c.id === activeCaseId) ?? null,
    [cases, activeCaseId]
  );

  const selectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedMessageId) ?? null,
    [messages, selectedMessageId]
  );

  const caseSavedSearches = useMemo(
    () => savedSearches.filter((s) => s.caseId === activeCaseId),
    [savedSearches, activeCaseId]
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    window.localStorage.setItem("elnor_theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    window.localStorage.setItem("elnor_sidebar_width", String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    window.localStorage.setItem("elnor_inspector_width", String(inspectorWidth));
  }, [inspectorWidth]);

  useEffect(() => {
    window.localStorage.setItem("elnor_saved_searches", JSON.stringify(savedSearches));
  }, [savedSearches]);

  useEffect(() => {
    window.localStorage.setItem("elnor_ai_enabled", aiEnabled ? "true" : "false");
  }, [aiEnabled]);

  useEffect(() => {
    if (!window.elnorDesktop?.onDownloadComplete) return;
    return window.elnorDesktop.onDownloadComplete((info) => {
      setDownloadToast(info);
      window.setTimeout(() => {
        setDownloadToast((curr) => (curr?.savePath === info.savePath ? null : curr));
      }, 9000);
    });
  }, []);

  // Drag-resize mouse handlers (zero CSS transitions during drag)
  useEffect(() => {
    if (!resizingSide) return;
    const handleMove = (e: MouseEvent) => {
      const dx = e.clientX - resizeStartRef.current.x;
      if (resizingSide === "sidebar") {
        const next = Math.max(
          MIN_SIDEBAR_WIDTH,
          Math.min(MAX_SIDEBAR_WIDTH, resizeStartRef.current.startWidth + dx)
        );
        setSidebarWidth(next);
      } else {
        const next = Math.max(
          MIN_INSPECTOR_WIDTH,
          Math.min(MAX_INSPECTOR_WIDTH, resizeStartRef.current.startWidth - dx)
        );
        setInspectorWidth(next);
      }
    };
    const handleUp = () => setResizingSide(null);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, [resizingSide]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(filters.q);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [filters.q]);

  useEffect(() => {
    let cancelled = false;
    listCases()
      .then((list) => {
        if (cancelled) return;
        setCases(list);
        if (list.length > 0) {
          setActiveCaseId(list[0].id);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setSidebarError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshCases = useCallback(async (selectId?: string) => {
    const list = await listCases();
    setCases(list);
    if (selectId) {
      setActiveCaseId(selectId);
    } else if (list.length > 0) {
      setActiveCaseId((prev) =>
        prev && list.some((c) => c.id === prev) ? prev : list[0].id
      );
    } else {
      setActiveCaseId(null);
    }
  }, []);

  const loadMessages = useCallback(async () => {
    if (!activeCaseId) {
      setMessages([]);
      setParticipants([]);
      return;
    }
    setLoadingMessages(true);
    try {
      const effectiveFilters: FilterState = { ...filters, q: debouncedQuery };
      const res = await getCaseMessages(activeCaseId, effectiveFilters);
      setMessages(res.messages);
      setParticipants(res.participants);
      setActiveMatchIdx(0);
    } catch (err) {
      setBannerMessage(
        err instanceof Error ? err.message : "Failed to load messages."
      );
    } finally {
      setLoadingMessages(false);
    }
  }, [
    activeCaseId,
    debouncedQuery,
    filters.sourceId,
    filters.custodianId,
    filters.sender,
    filters.dateFrom,
    filters.dateTo,
    filters.mediaOnly,
    filters.tag,
    filters.hasException,
  ]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  // Hydrate indexing status
  useEffect(() => {
    if (!activeCaseId) {
      setIndexingStatus(null);
      setAiStatus(null);
      return;
    }
    let cancelled = false;
    getIndexingStatus(activeCaseId)
      .then((s) => {
        if (!cancelled) setIndexingStatus(s);
      })
      .catch(() => {
        if (!cancelled) setIndexingStatus(null);
      });
    if (aiEnabled) {
      getAiStatus(activeCaseId)
        .then((s) => !cancelled && setAiStatus(s))
        .catch(() => !cancelled && setAiStatus(null));
    }
    return () => {
      cancelled = true;
    };
  }, [activeCaseId, activeCase?.total_messages, activeCase?.total_documents, aiEnabled]);

  const showIndexingCompleteToast = useCallback((st: IndexingStatusResponse) => {
    if (st.overall_status !== "completed") return;
    const ocrDone = st.ocr.completed;
    const audDone = st.audio.completed;
    if (ocrDone === 0 && audDone === 0) return;
    const parts: string[] = [];
    if (ocrDone > 0) parts.push(`${ocrDone} file${ocrDone === 1 ? "" : "s"} OCR'd`);
    if (audDone > 0) parts.push(`${audDone} voice note${audDone === 1 ? "" : "s"} transcribed`);
    const summary = `Media indexed · ${parts.join(", ")}`;
    setCompletionToast(summary);
    window.setTimeout(() => {
      setCompletionToast((curr) => (curr === summary ? null : curr));
    }, 6000);
  }, []);

  // Poll Indexing Status cleanly
  useEffect(() => {
    if (!activeCaseId || indexingStatus?.overall_status !== "indexing") return;
    const interval = window.setInterval(async () => {
      try {
        const next = await getIndexingStatus(activeCaseId);
        setIndexingStatus(next);
        if (next.overall_status !== "indexing") {
          window.clearInterval(interval);
          await loadMessages();
          await refreshCases(activeCaseId);
          showIndexingCompleteToast(next);
          if (next.overall_status === "error" && next.notice) {
            setBannerMessage(next.notice);
          }
        }
      } catch {
        window.clearInterval(interval);
      }
    }, 550);
    return () => window.clearInterval(interval);
  }, [
    activeCaseId,
    indexingStatus?.overall_status,
    loadMessages,
    refreshCases,
    showIndexingCompleteToast,
  ]);

  // Poll AI Review
  useEffect(() => {
    if (
      !activeCaseId ||
      !aiStatus ||
      (aiStatus.status !== "downloading" && aiStatus.status !== "running")
    ) {
      return;
    }
    const interval = window.setInterval(async () => {
      try {
        const next = await getAiStatus(activeCaseId);
        setAiStatus(next);
        if (next.status !== "downloading" && next.status !== "running") {
          window.clearInterval(interval);
        }
      } catch {
        window.clearInterval(interval);
      }
    }, 700);
    return () => window.clearInterval(interval);
  }, [activeCaseId, aiStatus?.status]);

  const scrollMessageIntoView = useCallback((msgId: number, flash = false) => {
    const el = document.getElementById(`msg-row-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (flash) {
      setFlashNonce((n) => n + 1);
    }
  }, []);

  const handleJumpToMsg = useCallback(
    (evidenceSourceId: string, seqNum: number) => {
      setActiveView("review");
      const target = messages.find(
        (m) => m.evidence_source_id === evidenceSourceId && m.seq_num === seqNum
      );
      if (target) {
        setSelectedMessageId(target.id);
        setInspectorOpen(true);
        window.setTimeout(() => scrollMessageIntoView(target.id, true), 80);
      }
    },
    [messages, scrollMessageIntoView]
  );

  const handleViewInContext = useCallback(
    async (msg: MessageItem) => {
      if (!activeCaseId) return;
      setReturnContext({
        label: "Back to previous filter",
        prevFilters: { ...filters },
        prevView: activeView,
      });
      setFilters(EMPTY_FILTERS);
      setDebouncedQuery("");
      setActiveView("review");
      setSelectedMessageId(msg.id);
      setInspectorOpen(true);
      const res = await getCaseMessages(activeCaseId, EMPTY_FILTERS);
      setMessages(res.messages);
      window.setTimeout(() => scrollMessageIntoView(msg.id, true), 120);
    },
    [activeCaseId, filters, activeView, scrollMessageIntoView]
  );

  const handleJumpToSeqGlobal = useCallback(
    async (seqNum: number, messageId?: number) => {
      if (!activeCaseId) return;
      setReturnContext({
        label: "Back to AI Review",
        prevFilters: { ...filters },
        prevView: "ai",
      });
      setActiveView("review");
      setInspectorOpen(true);
      let target = messages.find((m) =>
        messageId ? m.id === messageId : m.seq_num === seqNum
      );
      if (!target) {
        setFilters(EMPTY_FILTERS);
        setDebouncedQuery("");
        const all = await getCaseMessages(activeCaseId, EMPTY_FILTERS);
        setMessages(all.messages);
        target = all.messages.find((m) =>
          messageId ? m.id === messageId : m.seq_num === seqNum
        );
      }
      if (target) {
        setSelectedMessageId(target.id);
        window.setTimeout(() => scrollMessageIntoView(target!.id, true), 120);
      }
    },
    [activeCaseId, filters, messages, scrollMessageIntoView]
  );

  const handleLoadDemo = async () => {
    setLoadingDemo(true);
    setSidebarError(null);
    setBannerMessage(null);
    setReturnContext(null);
    try {
      const created = await loadDemoCase();
      setFilters(EMPTY_FILTERS);
      setDebouncedQuery("");
      setSelectedMessageId(null);
      setCheckedMessageIds([]);
      setActiveView("review");
      await refreshCases(created.id);
      const st = await getIndexingStatus(created.id);
      setIndexingStatus(st);
      if (st.overall_status === "completed") {
        showIndexingCompleteToast(st);
      }
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : "Failed to load demo matter.");
    } finally {
      setLoadingDemo(false);
    }
  };

  const handleCaseCreated = async (created: CaseSummary) => {
    setFilters(EMPTY_FILTERS);
    setDebouncedQuery("");
    setSelectedMessageId(null);
    setCheckedMessageIds([]);
    setReturnContext(null);
    setActiveView("review");
    await refreshCases(created.id);
    if (created.total_sources > 0) {
      getIndexingStatus(created.id).then(setIndexingStatus).catch(() => {});
    }
  };

  const handleCaseUpdated = async (updated: CaseSummary) => {
    setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    await loadMessages();
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || !activeCaseId) {
      if (pendingDelete?.kind === "case") {
        // Proceed with deleting non-active case too
      } else {
        setPendingDelete(null);
        return;
      }
    }
    if (!pendingDelete) return;
    setDeleteBusy(true);
    try {
      if (pendingDelete.kind === "case") {
        await deleteCase(pendingDelete.id);
        if (pendingDelete.id === activeCaseId) {
          setSelectedMessageId(null);
          setCheckedMessageIds([]);
          setReturnContext(null);
        }
        await refreshCases();
      } else if (pendingDelete.kind === "custodian" && activeCaseId) {
        await deleteCustodian(activeCaseId, pendingDelete.id);
        await refreshCases(activeCaseId);
      } else if (pendingDelete.kind === "source" && activeCaseId) {
        const updated = await deleteCaseSource(activeCaseId, pendingDelete.id);
        await handleCaseUpdated(updated);
      } else if (pendingDelete.kind === "document" && activeCaseId) {
        const updated = await deleteCaseDocument(activeCaseId, pendingDelete.id);
        await handleCaseUpdated(updated);
      }
      setPendingDelete(null);
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "Delete failed.");
      setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleChangeTimezone = async (timezone: string) => {
    if (!activeCaseId) return;
    try {
      const updated = await updateCase(activeCaseId, { timezone });
      setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      await loadMessages();
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "Failed to update timezone.");
    }
  };

  const handleCodingSchemaSaved = async (nextGroups: CodingGroupSchema[]) => {
    if (!activeCaseId) return;
    setCases((prev) =>
      prev.map((c) => (c.id === activeCaseId ? { ...c, coding_groups: nextGroups } : c))
    );
  };

  const handleToggleTag = useCallback(
    async (msg: MessageItem, tag: string) => {
      const nextTags = applySchemaTagTransition(
        msg.tags,
        tag,
        "toggle",
        activeCase?.coding_groups
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, tags: nextTags } : m))
      );
      try {
        const updated = await patchMessage(msg.id, { tags: nextTags });
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      } catch (err) {
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)));
        setBannerMessage(err instanceof Error ? err.message : "Failed to save tag.");
      }
    },
    [activeCase?.coding_groups]
  );

  const handleToggleCheckMessage = useCallback(
    (msg: MessageItem, shiftKey: boolean) => {
      setCheckedMessageIds((prev) => {
        if (shiftKey && lastClickedCheckIdRef.current !== null) {
          const idxA = messages.findIndex((m) => m.id === lastClickedCheckIdRef.current);
          const idxB = messages.findIndex((m) => m.id === msg.id);
          if (idxA !== -1 && idxB !== -1) {
            const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
            const rangeIds = messages.slice(lo, hi + 1).map((m) => m.id);
            return Array.from(new Set([...prev, ...rangeIds]));
          }
        }
        lastClickedCheckIdRef.current = msg.id;
        return prev.includes(msg.id)
          ? prev.filter((id) => id !== msg.id)
          : [...prev, msg.id];
      });
    },
    [messages]
  );

  const handleBulkApplyTag = async (tagLabel: string) => {
    if (!activeCaseId || checkedMessageIds.length === 0) return;
    try {
      const res = await bulkTagMessages(activeCaseId, checkedMessageIds, tagLabel, "add");
      const updatedMap = new Map(res.messages.map((m) => [m.id, m]));
      setMessages((prev) => prev.map((m) => updatedMap.get(m.id) ?? m));
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "Bulk coding failed.");
    }
  };

  const handleSaveNotes = useCallback(async (messageId: number, notes: string) => {
    try {
      const updated = await patchMessage(messageId, { notes });
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "Failed to save notes.");
    }
  }, []);

  const handleReindexMedia = async (payload: ReindexPayload) => {
    if (!activeCaseId) return;
    setBannerMessage(null);
    try {
      const next = await reindexCaseMedia(activeCaseId, payload);
      setIndexingStatus(next);
      if (next.overall_status !== "indexing") {
        await loadMessages();
        await refreshCases(activeCaseId);
        showIndexingCompleteToast(next);
        if (next.overall_status === "error" && next.notice) {
          setBannerMessage(next.notice);
        }
      }
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "Reindex request failed.");
    }
  };

  const handleCancelIndexing = async () => {
    if (!activeCaseId) return;
    try {
      const next = await cancelCaseIndexing(activeCaseId);
      setIndexingStatus(next);
    } catch {
      /* ignore */
    }
  };

  const handleSaveCurrentSearch = () => {
    if (!activeCaseId) return;
    const parts: string[] = [];
    if (filters.q.trim()) parts.push(`"${filters.q.trim()}"`);
    if (filters.tag) parts.push(`Tag:${filters.tag}`);
    if (filters.sender) parts.push(filters.sender);
    if (filters.mediaOnly) parts.push("Media");
    if (filters.hasException) parts.push("Exceptions");
    const label = parts.join(" · ") || "Saved View";
    setSavedSearches((prev) => [
      {
        id: `ss-${Date.now()}`,
        caseId: activeCaseId,
        name: label,
        filters: { ...filters },
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
  };

  const handleOpenMessagePreview = (msg: MessageItem) => {
    if (!activeCaseId || (!msg.attachment_rel_path && !msg.attachment_name)) return;
    setPreviewTarget({
      mode: "message",
      caseId: activeCaseId,
      sourceId: msg.evidence_source_id,
      relPath: msg.attachment_rel_path || msg.attachment_name || "",
      filename: msg.attachment_name || "Attachment",
      sha256: msg.attachment_sha256,
      sizeBytes: msg.attachment_size_bytes,
      mimeType: msg.attachment_mime,
      ocrText: msg.ocr_text,
      transcript: msg.transcript,
      transcriptEn: msg.transcript_en,
      detectedLanguage: msg.detected_language,
    });
  };

  const handleOpenDocumentPreview = (doc: CaseDocument) => {
    if (!activeCaseId) return;
    setPreviewTarget({
      mode: "document",
      caseId: activeCaseId,
      docId: doc.id,
      filename: doc.filename,
      sha256: doc.sha256,
      sizeBytes: doc.size_bytes,
      mimeType: doc.mime_type,
      ocrText: doc.extracted_text,
    });
  };

  const activeMatchMessageId =
    debouncedQuery.trim() && messages.length > 0
      ? (messages[Math.min(activeMatchIdx, messages.length - 1)]?.id ?? null)
      : null;

  const stepSearchMatch = (delta: number) => {
    if (messages.length === 0) return;
    const nextIdx = (activeMatchIdx + delta + messages.length) % messages.length;
    setActiveMatchIdx(nextIdx);
    const hit = messages[nextIdx];
    if (hit) {
      setActiveView("review");
      setSelectedMessageId(hit.id);
      scrollMessageIntoView(hit.id, true);
    }
  };

  const shortcutMap = useMemo(() => {
    const map = new Map<string, string>();
    const groups = activeCase?.coding_groups ?? [];
    for (const grp of groups) {
      for (const t of grp.tags) {
        const key = (t.shortcut || "").trim().toUpperCase();
        if (key && key !== "N" && key !== "C") {
          map.set(key, t.label);
        }
      }
    }
    if (map.size === 0) {
      map.set("K", "Key");
      map.set("P", "Privileged");
      map.set("F", "Follow-Up");
    }
    return map;
  }, [activeCase?.coding_groups]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape") {
        if (pendingDelete) return setPendingDelete(null);
        if (previewTarget) return setPreviewTarget(null);
        if (showShortcuts) return setShowShortcuts(false);
        if (showCodingModal) return setShowCodingModal(false);
        if (showNewCase) return setShowNewCase(false);
        if (showManifest) return setShowManifest(false);
        if (showExceptions) return setShowExceptions(false);
        if (showExport) return setShowExport(false);
        if (checkedMessageIds.length > 0) return setCheckedMessageIds([]);
        if (filters.q) return setFilters((f) => ({ ...f, q: "" }));
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (e.key === "?" && !isInputFocused && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }

      if (
        pendingDelete ||
        showNewCase ||
        showCodingModal ||
        showManifest ||
        showExceptions ||
        showShortcuts ||
        showExport ||
        previewTarget ||
        activeView !== "review"
      ) {
        return;
      }

      if (isInputFocused || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (messages.length === 0) return;
        e.preventDefault();
        const currIdx = messages.findIndex((m) => m.id === selectedMessageId);
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          currIdx === -1
            ? delta > 0
              ? 0
              : messages.length - 1
            : Math.max(0, Math.min(messages.length - 1, currIdx + delta));
        const nextMsg = messages[nextIdx];
        if (nextMsg) {
          setSelectedMessageId(nextMsg.id);
          setInspectorOpen(true);
          scrollMessageIntoView(nextMsg.id, false);
        }
        return;
      }

      if (!selectedMessage) return;

      const upper = e.key.toUpperCase();
      if (upper === "N") {
        e.preventDefault();
        setInspectorOpen(true);
        window.setTimeout(() => notesRef.current?.focus(), 40);
        return;
      }

      if (upper === "C") {
        e.preventDefault();
        const text = formatCourtCitation(selectedMessage, activeCase?.timezone ?? "");
        navigator.clipboard
          .writeText(text)
          .then(() => {
            setCitationCopiedExternally(true);
            window.setTimeout(() => setCitationCopiedExternally(false), 1500);
          })
          .catch(() => {});
        return;
      }

      const tagLabel = shortcutMap.get(upper);
      if (tagLabel) {
        e.preventDefault();
        handleToggleTag(selectedMessage, tagLabel);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    messages,
    selectedMessage,
    selectedMessageId,
    checkedMessageIds.length,
    filters.q,
    activeCase?.timezone,
    activeView,
    pendingDelete,
    showNewCase,
    showCodingModal,
    showManifest,
    showExceptions,
    showShortcuts,
    showExport,
    previewTarget,
    shortcutMap,
    handleToggleTag,
    scrollMessageIntoView,
  ]);

  const hasActiveFilters = Boolean(
    filters.q ||
      filters.sourceId ||
      filters.custodianId ||
      filters.sender ||
      filters.dateFrom ||
      filters.dateTo ||
      filters.mediaOnly ||
      filters.tag ||
      filters.hasException
  );

  const returnBanner: ReturnContextBanner | null = returnContext
    ? {
        label: returnContext.label,
        onReturn: () => {
          const ctx = returnContext;
          setReturnContext(null);
          setFilters(ctx.prevFilters);
          setDebouncedQuery(ctx.prevFilters.q);
          setActiveView(ctx.prevView);
        },
      }
    : null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="h-screen w-screen overflow-hidden flex flex-col bg-white text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50 select-none sm:select-auto">
        <TopBar
          activeCase={activeCase}
          activeView={activeView}
          onChangeView={setActiveView}
          aiEnabled={aiEnabled}
          aiStatus={aiStatus}
          searchQuery={filters.q}
          onSearchChange={(q) => {
            setFilters((f) => ({ ...f, q }));
            if (q.trim() && activeView !== "review") {
              setActiveView("review");
            }
          }}
          searchInputRef={searchInputRef}
          matchCount={debouncedQuery.trim() ? messages.length : 0}
          activeMatchIdx={activeMatchIdx}
          onPrevMatch={() => stepSearchMatch(-1)}
          onNextMatch={() => stepSearchMatch(1)}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((v) => !v)}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onOpenManifest={() => setShowManifest(true)}
          onOpenExceptions={() => setShowExceptions(true)}
          onOpenShortcuts={() => setShowShortcuts(true)}
          onOpenExport={() => setShowExport(true)}
          indexingStatus={indexingStatus}
          ocrLangPack={ocrLangPack}
          onChangeOcrLangPack={setOcrLangPack}
          deepVisionOcr={deepVisionOcr}
          onChangeDeepVisionOcr={setDeepVisionOcr}
          whisperModel={whisperModel}
          onChangeWhisperModel={setWhisperModel}
          translateToEnglish={translateToEnglish}
          onChangeTranslateToEnglish={setTranslateToEnglish}
          onReindexMedia={handleReindexMedia}
          onCancelIndexing={handleCancelIndexing}
        />

        {/* Dismissible Status / Error Banner */}
        <AnimatePresence>
          {bannerMessage && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="border-b border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/60"
            >
              <div className="px-4 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>{bannerMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerMessage(null)}
                  aria-label="Dismiss error banner"
                  className="p-0.5 rounded text-amber-700 hover:bg-amber-200/60 dark:text-amber-300 dark:hover:bg-amber-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main 3-Pane Resizable Workspace */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <Sidebar
            open={sidebarOpen}
            width={sidebarWidth}
            isResizing={resizingSide === "sidebar"}
            cases={cases}
            activeCase={activeCase}
            participants={participants}
            filters={filters}
            savedSearches={caseSavedSearches}
            timeDisplayMode={timeDisplayMode}
            loadingDemo={loadingDemo}
            errorMsg={sidebarError}
            onSelectCase={(cid) => {
              setActiveCaseId(cid);
              setFilters(EMPTY_FILTERS);
              setDebouncedQuery("");
              setSelectedMessageId(null);
              setCheckedMessageIds([]);
              setReturnContext(null);
            }}
            onRequestDeleteCase={(c) =>
              setPendingDelete({ kind: "case", id: c.id, label: c.name })
            }
            onOpenNewCase={() => setShowNewCase(true)}
            onLoadDemo={handleLoadDemo}
            onOpenBrief={() => setActiveView("brief")}
            onChangeTimezone={handleChangeTimezone}
            onChangeTimeDisplayMode={setTimeDisplayMode}
            onChangeFilters={(next) => {
              setFilters(next);
              if (activeView !== "review") setActiveView("review");
            }}
            onClearFilters={() => {
              setFilters(EMPTY_FILTERS);
              setDebouncedQuery("");
              setReturnContext(null);
            }}
            onSaveSearch={handleSaveCurrentSearch}
            onApplySavedSearch={(saved) => {
              setFilters({ ...saved.filters });
              setActiveView("review");
            }}
            onDeleteSavedSearch={(id) =>
              setSavedSearches((prev) => prev.filter((s) => s.id !== id))
            }
          />

          {/* 4px Drag Handle: Sidebar <-> Center */}
          {sidebarOpen && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize left sidebar"
              title="Drag to resize · Double-click to reset"
              onMouseDown={(e) => {
                resizeStartRef.current = { x: e.clientX, startWidth: sidebarWidth };
                setResizingSide("sidebar");
              }}
              onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
              className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-zinc-400/50 active:bg-zinc-500 transition-colors"
            />
          )}

          {/* Center Pane Switcher with Instant-Switch Crossfade */}
          {(!activeCase || activeView === "review") && (
            <motion.div
              key="view-review"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="flex-1 min-w-0 flex overflow-hidden"
            >
              <ChatCanvas
                activeCase={activeCase}
                filters={filters}
                messages={messages}
                loadingMessages={loadingMessages}
                selectedMessageId={selectedMessageId}
                checkedMessageIds={checkedMessageIds}
                activeMatchMessageId={activeMatchMessageId}
                flashNonce={flashNonce}
                searchQuery={debouncedQuery}
                timeDisplayMode={timeDisplayMode}
                returnBanner={returnBanner}
                onDismissReturnBanner={() => setReturnContext(null)}
                onChangeFilters={setFilters}
                onSelectMessage={(msg, shiftKey) => {
                  if (shiftKey) {
                    handleToggleCheckMessage(msg, true);
                    return;
                  }
                  setSelectedMessageId(msg.id);
                  setInspectorOpen(true);
                }}
                onToggleCheckMessage={handleToggleCheckMessage}
                onClearChecked={() => setCheckedMessageIds([])}
                onSelectAllChecked={(ids) => setCheckedMessageIds(ids)}
                onBulkApplyTag={handleBulkApplyTag}
                onBulkExportSelected={() => setShowExport(true)}
                onOpenPreview={handleOpenMessagePreview}
                onViewInContext={handleViewInContext}
                onJumpToMsg={handleJumpToMsg}
                onOpenNewCase={() => setShowNewCase(true)}
                onLoadDemo={handleLoadDemo}
                loadingDemo={loadingDemo}
              />
            </motion.div>
          )}

          {activeCase && activeView === "brief" && (
            <motion.div
              key="view-brief"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="flex-1 min-w-0 flex overflow-hidden"
            >
              <CaseDocsView
                activeCase={activeCase}
                onCaseUpdated={handleCaseUpdated}
                onRefreshCase={() => refreshCases(activeCase.id)}
                onOpenCodingModal={() => setShowCodingModal(true)}
                onOpenDocPreview={handleOpenDocumentPreview}
                onRequestDeleteDoc={(doc: CaseDocument) =>
                  setPendingDelete({ kind: "document", id: doc.id, label: doc.filename })
                }
                onRequestDeleteCustodian={(c: Custodian) =>
                  setPendingDelete({ kind: "custodian", id: c.id, label: c.name })
                }
                onRequestDeleteSource={(src: EvidenceSource) =>
                  setPendingDelete({ kind: "source", id: src.id, label: src.label })
                }
              />
            </motion.div>
          )}

          {activeCase && activeView === "ai" && (
            <motion.div
              key="view-ai"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="flex-1 min-w-0 flex overflow-hidden"
            >
              <AiReviewView
                activeCase={activeCase}
                aiEnabled={aiEnabled}
                onToggleAiEnabled={setAiEnabled}
                aiStatus={aiStatus}
                onAiStatusChange={setAiStatus}
                onJumpToSeq={handleJumpToSeqGlobal}
                onRefreshCaseMessages={async () => {
                  await loadMessages();
                  await refreshCases(activeCase.id);
                }}
              />
            </motion.div>
          )}

          {/* 4px Drag Handle: Center <-> Inspector */}
          {activeView === "review" && inspectorOpen && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize evidence inspector"
              title="Drag to resize · Double-click to reset"
              onMouseDown={(e) => {
                resizeStartRef.current = { x: e.clientX, startWidth: inspectorWidth };
                setResizingSide("inspector");
              }}
              onDoubleClick={() => setInspectorWidth(DEFAULT_INSPECTOR_WIDTH)}
              className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-zinc-400/50 active:bg-zinc-500 transition-colors"
            />
          )}

          {activeView === "review" && (
            <InspectorDrawer
              open={inspectorOpen}
              width={inspectorWidth}
              isResizing={resizingSide === "inspector"}
              message={selectedMessage}
              codingGroups={activeCase?.coding_groups ?? []}
              timezone={activeCase?.timezone ?? "Asia/Kolkata"}
              notesRef={notesRef}
              citationCopiedExternally={citationCopiedExternally}
              onClose={() => setInspectorOpen(false)}
              onOpenCodingModal={() => setShowCodingModal(true)}
              onOpenShortcuts={() => setShowShortcuts(true)}
              onToggleTag={handleToggleTag}
              onSaveNotes={handleSaveNotes}
            />
          )}
        </div>

        {/* Peak-End Media Indexing Completion Toast */}
        <AnimatePresence>
          {completionToast && !downloadToast && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 flex items-center gap-2.5 text-xs"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="text-zinc-900 dark:text-zinc-100 font-medium">
                {completionToast}
              </span>
              <button
                type="button"
                onClick={() => setCompletionToast(null)}
                className="p-0.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 ml-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Native Electron Download Complete Toast */}
        <AnimatePresence>
          {downloadToast && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={VIEW_CROSSFADE_TRANSITION}
              className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-zinc-200 bg-white p-3.5 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 flex items-center gap-3"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                  Saved {downloadToast.filename}
                </div>
                <div className="text-[10px] font-mono text-zinc-400 truncate">
                  {downloadToast.savePath}
                </div>
              </div>
              {window.elnorDesktop?.showItemInFolder && (
                <button
                  type="button"
                  onClick={() =>
                    window.elnorDesktop?.showItemInFolder?.(downloadToast.savePath)
                  }
                  className="h-7 px-2.5 rounded text-[11px] font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1 shrink-0"
                >
                  <FolderOpen className="w-3 h-3" />
                  Show
                </button>
              )}
              <button
                type="button"
                onClick={() => setDownloadToast(null)}
                className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Modals */}
        <NewCaseModal
          open={showNewCase}
          onClose={() => setShowNewCase(false)}
          onCreated={handleCaseCreated}
          onLoadDemo={handleLoadDemo}
        />
        <CodingLayoutModal
          open={showCodingModal}
          caseId={activeCaseId}
          currentGroups={activeCase?.coding_groups ?? []}
          onClose={() => setShowCodingModal(false)}
          onSaved={handleCodingSchemaSaved}
        />
        <EvidenceViewerModal
          target={previewTarget}
          onClose={() => setPreviewTarget(null)}
        />
        <ManifestModal
          open={showManifest}
          caseId={activeCaseId}
          timezone={activeCase?.timezone}
          onClose={() => setShowManifest(false)}
        />
        <ExceptionsModal
          open={showExceptions}
          caseId={activeCaseId}
          onClose={() => setShowExceptions(false)}
          onJumpToMsg={(sourceId, seq) => {
            setShowExceptions(false);
            handleJumpToMsg(sourceId, seq);
          }}
        />
        <KeyboardShortcutsModal
          open={showShortcuts}
          codingGroups={activeCase?.coding_groups ?? []}
          onClose={() => setShowShortcuts(false)}
        />
        <ConfirmDeleteModal
          open={pendingDelete !== null}
          title={
            pendingDelete?.kind === "case"
              ? "Remove Case Matter"
              : pendingDelete?.kind === "custodian"
                ? "Remove Custodian"
                : pendingDelete?.kind === "source"
                  ? "Remove Chat Source"
                  : "Remove Reference Document"
          }
          itemName={pendingDelete?.label ?? ""}
          busy={deleteBusy}
          onCancel={() => setPendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
        <ExportModal
          open={showExport}
          activeCase={activeCase}
          activeSourceId={filters.sourceId}
          visibleMessageIds={messages.map((m) => m.id)}
          checkedMessageIds={checkedMessageIds}
          hasActiveFilters={hasActiveFilters}
          lastSavedDownload={downloadToast}
          onClose={() => setShowExport(false)}
        />
      </div>
    </MotionConfig>
  );
}
