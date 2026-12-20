import { AnimatePresence, motion } from "framer-motion";
import {
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  Clock,
  Database,
  Filter,
  Folder,
  Layers,
  Loader2,
  MessageSquare,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CaseSummary, FilterState, SavedSearch } from "../types";
import { CODING_TAGS, TAG_COLOR_DOT, TIMEZONE_OPTIONS } from "../utils/format";
import { EASE_OUT, FAST } from "../utils/motion";

interface SidebarProps {
  open: boolean;
  width: number;
  isResizing: boolean;
  cases: CaseSummary[];
  activeCase: CaseSummary | null;
  participants: string[];
  filters: FilterState;
  savedSearches: SavedSearch[];
  timeDisplayMode: "local" | "utc";
  loadingDemo: boolean;
  errorMsg: string | null;
  onSelectCase: (caseId: string) => void;
  onRequestDeleteCase: (targetCase: CaseSummary) => void;
  onOpenNewCase: () => void;
  onLoadDemo: () => void;
  onOpenBrief: () => void;
  onChangeTimezone: (tz: string) => void;
  onChangeTimeDisplayMode: (mode: "local" | "utc") => void;
  onChangeFilters: (next: FilterState) => void;
  onClearFilters: () => void;
  onSaveSearch: () => void;
  onApplySavedSearch: (saved: SavedSearch) => void;
  onDeleteSavedSearch: (id: string) => void;
}

export function Sidebar({
  open,
  width,
  cases,
  activeCase,
  participants,
  filters,
  savedSearches,
  timeDisplayMode,
  loadingDemo,
  errorMsg,
  onSelectCase,
  onRequestDeleteCase,
  onOpenNewCase,
  onLoadDemo,
  onOpenBrief,
  onChangeTimezone,
  onChangeTimeDisplayMode,
  onChangeFilters,
  onClearFilters,
  onSaveSearch,
  onApplySavedSearch,
  onDeleteSavedSearch,
}: SidebarProps) {
  const activeFacetCount = [
    filters.custodianId,
    filters.sender,
    filters.dateFrom,
    filters.dateTo,
    filters.mediaOnly ? "1" : "",
    filters.tag,
    filters.hasException ? "1" : "",
  ].filter(Boolean).length;

  const hasAnyActiveFilter = Boolean(filters.q || filters.sourceId || activeFacetCount > 0);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);

  // Auto-open Filters panel if user toggles a facet externally (e.g. saved search)
  useEffect(() => {
    if (activeFacetCount > 0) setFiltersOpen(true);
  }, [activeFacetCount]);

  const codingTagItems = useMemo(() => {
    if (!activeCase || !activeCase.coding_groups.length) {
      return CODING_TAGS.map((t) => ({ label: t.tag, color: t.color }));
    }
    const seen = new Set<string>();
    const out: { label: string; color: string }[] = [];
    for (const grp of activeCase.coding_groups) {
      for (const t of grp.tags) {
        if (!seen.has(t.label)) {
          seen.add(t.label);
          out.push({ label: t.label, color: t.color });
        }
      }
    }
    return out;
  }, [activeCase]);

  if (!open) return null;

  return (
    <aside
      style={{ width }}
      className="shrink-0 border-r border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-[#111113] flex flex-col overflow-hidden"
    >
      <div className="flex-1 flex flex-col overflow-y-auto">
        {/* Primary Matter Actions (Refined Monochrome) */}
        <div className="p-3 border-b border-zinc-200 dark:border-zinc-800 space-y-2">
          <button
            type="button"
            aria-label="New Case"
            onClick={onOpenNewCase}
            className="w-full h-9 px-3 rounded-md text-xs font-semibold bg-zinc-950 hover:bg-zinc-800 text-white dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors duration-150"
          >
            <Plus className="w-4 h-4" />
            <span>New Case</span>
          </button>

          {cases.length === 0 && (
            <button
              type="button"
              onClick={onLoadDemo}
              disabled={loadingDemo}
              className="w-full h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5 transition-colors duration-150"
            >
              {loadingDemo ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Database className="w-3.5 h-3.5 text-zinc-500" />
              )}
              <span>{loadingDemo ? "Loading Demo Case…" : "Load Demo Case"}</span>
            </button>
          )}

          {errorMsg && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Matters List */}
        <div className="p-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Matters ({cases.length})
            </span>
          </div>
          {cases.length === 0 ? (
            <p className="text-xs text-zinc-400 dark:text-zinc-500 py-1">
              No cases created yet.
            </p>
          ) : (
            <ul className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
              {cases.map((c) => {
                const isActive = activeCase?.id === c.id;
                return (
                  <li
                    key={c.id}
                    className={`group flex items-center justify-between gap-1.5 rounded-md px-2.5 py-1.5 text-xs cursor-pointer transition-colors duration-150 border ${
                      isActive
                        ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                        : "bg-white text-zinc-800 border-zinc-200/80 hover:border-zinc-300 dark:bg-zinc-900/60 dark:text-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                    }`}
                    onClick={() => onSelectCase(c.id)}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <div className="min-w-0">
                        <p className="font-medium truncate">{c.name}</p>
                        <p
                          className={`text-[10px] tabular-nums truncate ${
                            isActive
                              ? "text-zinc-300 dark:text-zinc-600"
                              : "text-zinc-400 dark:text-zinc-500"
                          }`}
                        >
                          {c.total_custodians} cust · {c.total_sources} chats ·{" "}
                          {c.total_messages} msgs
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestDeleteCase(c);
                      }}
                      aria-label={`Delete case ${c.name}`}
                      className={`opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded transition-opacity ${
                        isActive
                          ? "text-zinc-300 hover:text-white dark:text-zinc-600 dark:hover:text-zinc-950"
                          : "text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Chat Sources */}
        {activeCase && (
          <div className="p-3 border-b border-zinc-200 dark:border-zinc-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 flex items-center gap-1">
                <Layers className="w-3 h-3" />
                Chat Sources ({activeCase.sources.length})
              </span>
              <button
                type="button"
                onClick={onOpenBrief}
                className="text-[11px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                + Add Archive
              </button>
            </div>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() =>
                  onChangeFilters({ ...filters, sourceId: "", custodianId: "" })
                }
                className={`relative w-full text-left px-2.5 py-1.5 rounded-md text-xs flex items-center justify-between transition-colors ${
                  filters.sourceId === ""
                    ? "text-zinc-950 dark:text-zinc-50 font-medium"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                {filters.sourceId === "" && (
                  <motion.span
                    layoutId="activeSourcePill"
                    transition={{ duration: FAST, ease: EASE_OUT }}
                    className="absolute inset-0 rounded-md bg-white border border-zinc-200 shadow-sm dark:bg-zinc-800 dark:border-zinc-700"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5 truncate">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>All Chats (Unified)</span>
                </span>
                <span className="relative z-10 text-[10px] font-mono tabular-nums text-zinc-400">
                  {activeCase.total_messages}
                </span>
              </button>

              {activeCase.sources.map((src) => {
                const active = filters.sourceId === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() =>
                      onChangeFilters({ ...filters, sourceId: src.id, custodianId: "" })
                    }
                    className={`relative w-full text-left px-2.5 py-1.5 rounded-md text-xs flex items-center justify-between gap-2 transition-colors ${
                      active
                        ? "text-zinc-950 dark:text-zinc-50 font-medium"
                        : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="activeSourcePill"
                        transition={{ duration: FAST, ease: EASE_OUT }}
                        className="absolute inset-0 rounded-md bg-white border border-zinc-200 shadow-sm dark:bg-zinc-800 dark:border-zinc-700"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2 min-w-0">
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="min-w-0">
                        <span className="block truncate">{src.label}</span>
                        <span className="block text-[10px] text-zinc-400 truncate">
                          {src.custodian_name || "Unassigned"} · {src.source_platform}
                        </span>
                      </span>
                    </span>
                    <span className="relative z-10 text-[10px] font-mono tabular-nums text-zinc-400 shrink-0">
                      {src.total_messages}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Saved Searches */}
        {activeCase && (savedSearches.length > 0 || hasAnyActiveFilter) && (
          <div className="p-3 border-b border-zinc-200 dark:border-zinc-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 flex items-center gap-1">
                <Bookmark className="w-3 h-3" />
                Saved Searches ({savedSearches.length})
              </span>
              {hasAnyActiveFilter && (
                <button
                  type="button"
                  onClick={onSaveSearch}
                  title="Bookmark current search & filters"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
                >
                  <BookmarkPlus className="w-3 h-3" />
                  Save
                </button>
              )}
            </div>

            {savedSearches.length > 0 && (
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {savedSearches.map((saved) => (
                  <div
                    key={saved.id}
                    className="group flex items-center justify-between gap-1.5 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
                  >
                    <button
                      type="button"
                      onClick={() => onApplySavedSearch(saved)}
                      className="flex-1 text-left truncate text-zinc-800 dark:text-zinc-200 font-medium"
                    >
                      {saved.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSavedSearch(saved.id)}
                      aria-label={`Remove saved search ${saved.name}`}
                      className="text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Time Display Row + Progressive Disclosure Filters */}
        {activeCase && (
          <div className="flex-1 divide-y divide-zinc-200 dark:divide-zinc-800">
            {/* Collapsible Filters */}
            <div>
              <div className="px-3 py-2.5 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  aria-expanded={filtersOpen}
                  className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  <Filter className="w-3 h-3" />
                  <span>Filters</span>
                  {activeFacetCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-zinc-950 text-white text-[10px] font-mono tabular-nums dark:bg-white dark:text-zinc-950">
                      {activeFacetCount}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      filtersOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {hasAnyActiveFilter && (
                  <button
                    type="button"
                    onClick={onClearFilters}
                    className="text-[11px] font-medium text-zinc-700 underline hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>

              <AnimatePresence initial={false}>
                {filtersOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: FAST, ease: EASE_OUT }}
                    className="overflow-hidden"
                  >
                    <div className="px-3 pb-3 space-y-3">
                      {activeCase.custodians.length > 0 && (
                        <div className="space-y-1">
                          <label
                            htmlFor="filter-custodian-select"
                            className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                          >
                            Custodian Scope
                          </label>
                          <select
                            id="filter-custodian-select"
                            value={filters.custodianId}
                            onChange={(e) =>
                              onChangeFilters({ ...filters, custodianId: e.target.value })
                            }
                            className="w-full h-8 px-2 text-xs rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          >
                            <option value="">All Custodians</option>
                            {activeCase.custodians.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="space-y-1">
                        <label
                          htmlFor="filter-participant-select"
                          className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                        >
                          Participant
                        </label>
                        <select
                          id="filter-participant-select"
                          value={filters.sender}
                          onChange={(e) =>
                            onChangeFilters({ ...filters, sender: e.target.value })
                          }
                          className="w-full h-8 px-2 text-xs rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        >
                          <option value="">All Participants</option>
                          {participants.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label
                            htmlFor="filter-date-from"
                            className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                          >
                            From
                          </label>
                          <input
                            id="filter-date-from"
                            type="date"
                            value={filters.dateFrom}
                            onChange={(e) =>
                              onChangeFilters({ ...filters, dateFrom: e.target.value })
                            }
                            className="w-full h-8 px-1.5 text-[11px] rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="filter-date-to"
                            className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                          >
                            To
                          </label>
                          <input
                            id="filter-date-to"
                            type="date"
                            value={filters.dateTo}
                            onChange={(e) =>
                              onChangeFilters({ ...filters, dateTo: e.target.value })
                            }
                            className="w-full h-8 px-1.5 text-[11px] rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                          Coding Tag
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {codingTagItems.map(({ label, color }) => {
                            const active = filters.tag === label;
                            return (
                              <button
                                key={label}
                                type="button"
                                onClick={() =>
                                  onChangeFilters({ ...filters, tag: active ? "" : label })
                                }
                                className={`px-2 py-1 rounded-md text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors duration-150 ${
                                  active
                                    ? "border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    TAG_COLOR_DOT[color] ?? TAG_COLOR_DOT.zinc
                                  }`}
                                />
                                <span>{label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-2 pt-0.5">
                        <label
                          htmlFor="filter-media-only"
                          className="flex items-center justify-between text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                        >
                          <span>Media Attachments Only</span>
                          <input
                            id="filter-media-only"
                            type="checkbox"
                            checked={filters.mediaOnly}
                            onChange={(e) =>
                              onChangeFilters({ ...filters, mediaOnly: e.target.checked })
                            }
                            className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                          />
                        </label>
                        <label
                          htmlFor="filter-exceptions-only"
                          className="flex items-center justify-between text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                        >
                          <span>Exceptions Only</span>
                          <input
                            id="filter-exceptions-only"
                            type="checkbox"
                            checked={filters.hasException}
                            onChange={(e) =>
                              onChangeFilters({ ...filters, hasException: e.target.checked })
                            }
                            className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-900"
                          />
                        </label>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Compact Collapsible Time Display */}
            <div>
              <button
                type="button"
                onClick={() => setTimeOpen((v) => !v)}
                aria-expanded={timeOpen}
                className="w-full px-3 py-2.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3 h-3" />
                  <span>Time Display</span>
                </span>
                <span className="text-[10px] font-mono lowercase text-zinc-400 flex items-center gap-1">
                  <span>{timeDisplayMode === "utc" ? "UTC" : activeCase.timezone.split("/").pop()}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      timeOpen ? "rotate-180" : ""
                    }`}
                  />
                </span>
              </button>

              <AnimatePresence initial={false}>
                {timeOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: FAST, ease: EASE_OUT }}
                    className="overflow-hidden"
                  >
                    <div className="px-3 pb-3 space-y-2.5">
                      <select
                        id="case-timezone-select"
                        aria-label="Display Timezone"
                        value={activeCase.timezone}
                        onChange={(e) => onChangeTimezone(e.target.value)}
                        className="w-full h-8 px-2 text-xs rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      >
                        {TIMEZONE_OPTIONS.map((tz) => (
                          <option key={tz.value} value={tz.value}>
                            {tz.label}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                          Bubble Clock
                        </span>
                        <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
                          <button
                            type="button"
                            onClick={() => onChangeTimeDisplayMode("local")}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded ${
                              timeDisplayMode === "local"
                                ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400"
                            }`}
                          >
                            Local
                          </button>
                          <button
                            type="button"
                            onClick={() => onChangeTimeDisplayMode("utc")}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded ${
                              timeDisplayMode === "utc"
                                ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-800 dark:text-zinc-100"
                                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400"
                            }`}
                          >
                            UTC
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
