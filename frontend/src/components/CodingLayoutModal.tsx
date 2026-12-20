import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Loader2,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { fetchCodingTemplates, patchCodingSchema } from "../api/client";
import type {
  CodingGroupInput,
  CodingGroupSchema,
  CodingTagDef,
  CodingTemplate,
} from "../types";
import { TAG_COLOR_DOT } from "../utils/format";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";

interface CodingLayoutModalProps {
  open: boolean;
  caseId: string | null;
  currentGroups: CodingGroupSchema[];
  onClose: () => void;
  onSaved: (nextGroups: CodingGroupSchema[]) => void;
}

const COLOR_OPTIONS = [
  { id: "emerald", label: "Emerald" },
  { id: "zinc", label: "Graphite" },
  { id: "stone", label: "Stone" },
  { id: "amber", label: "Amber" },
  { id: "rose", label: "Rose" },
  { id: "orange", label: "Orange" },
  { id: "blue", label: "Cobalt" },
  { id: "violet", label: "Violet" },
  { id: "sky", label: "Sky" },
];

function cloneGroups(groups: CodingGroupSchema[] | CodingGroupInput[]): CodingGroupInput[] {
  return groups.map((g, gi) => ({
    id: g.id ?? undefined,
    group_name: g.group_name,
    selection_mode: g.selection_mode,
    sort_order: gi,
    tags: g.tags.map((t) => ({ ...t })),
  }));
}

export function CodingLayoutModal({
  open,
  caseId,
  currentGroups,
  onClose,
  onSaved,
}: CodingLayoutModalProps) {
  const [templates, setTemplates] = useState<CodingTemplate[]>([]);
  const [draftGroups, setDraftGroups] = useState<CodingGroupInput[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraftGroups(cloneGroups(currentGroups));
    setError(null);
    fetchCodingTemplates()
      .then(setTemplates)
      .catch(() => {
        /* ignore optional preset load failure */
      });
  }, [open, currentGroups]);

  const applyTemplate = (tpl: CodingTemplate) => {
    setDraftGroups(cloneGroups(tpl.groups));
    setError(null);
  };

  const addGroup = () => {
    setDraftGroups((prev) => [
      ...prev,
      {
        group_name: `Issue Group ${prev.length + 1}`,
        selection_mode: "multi",
        sort_order: prev.length,
        tags: [
          {
            id: `tag_${Date.now()}`,
            label: "New Tag",
            color: "zinc",
            shortcut: "",
          },
        ],
      },
    ]);
  };

  const moveGroup = (index: number, delta: -1 | 1) => {
    setDraftGroups((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy.map((g, idx) => ({ ...g, sort_order: idx }));
    });
  };

  const deleteGroup = (index: number) => {
    setDraftGroups((prev) =>
      prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev
    );
  };

  const updateGroupField = (
    index: number,
    patch: Partial<Pick<CodingGroupInput, "group_name" | "selection_mode">>
  ) => {
    setDraftGroups((prev) =>
      prev.map((g, idx) => (idx === index ? { ...g, ...patch } : g))
    );
  };

  const addTagToGroup = (groupIdx: number) => {
    setDraftGroups((prev) =>
      prev.map((g, idx) => {
        if (idx !== groupIdx) return g;
        const nextTag: CodingTagDef = {
          id: `tag_${Date.now()}_${g.tags.length}`,
          label: "",
          color: "zinc",
          shortcut: "",
        };
        return { ...g, tags: [...g.tags, nextTag] };
      })
    );
  };

  const updateTagInGroup = (
    groupIdx: number,
    tagIdx: number,
    patch: Partial<CodingTagDef>
  ) => {
    setDraftGroups((prev) =>
      prev.map((g, gi) => {
        if (gi !== groupIdx) return g;
        return {
          ...g,
          tags: g.tags.map((t, ti) => (ti === tagIdx ? { ...t, ...patch } : t)),
        };
      })
    );
  };

  const removeTagFromGroup = (groupIdx: number, tagIdx: number) => {
    setDraftGroups((prev) =>
      prev.map((g, gi) => {
        if (gi !== groupIdx) return g;
        return { ...g, tags: g.tags.filter((_, ti) => ti !== tagIdx) };
      })
    );
  };

  const handleSave = async () => {
    if (!caseId) return;
    const cleaned: CodingGroupInput[] = [];
    for (let i = 0; i < draftGroups.length; i += 1) {
      const grp = draftGroups[i];
      const validTags = grp.tags
        .filter((t) => t.label.trim().length > 0)
        .map((t, ti) => ({
          id:
            t.id && !t.id.startsWith("tag_")
              ? t.id
              : t.label
                  .trim()
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "_")
                  .replace(/^_|_$/g, "") || `tag_${i}_${ti}`,
          label: t.label.trim(),
          color: t.color || "zinc",
          shortcut: t.shortcut.trim().toUpperCase().slice(0, 1),
        }));
      if (!grp.group_name.trim()) {
        setError("Each coding group must have a name.");
        return;
      }
      if (validTags.length === 0) {
        setError(`Group "${grp.group_name}" needs at least one named tag.`);
        return;
      }
      cleaned.push({
        id: grp.id,
        group_name: grp.group_name.trim(),
        selection_mode: grp.selection_mode,
        sort_order: cleaned.length,
        tags: validTags,
      });
    }

    setSaving(true);
    setError(null);
    try {
      const next = await patchCodingSchema(caseId, { groups: cleaned });
      onSaved(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save coding schema.");
    } finally {
      setSaving(false);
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
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={MODAL_CARD_TRANSITION}
            className="w-full max-w-3xl max-h-[88vh] rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 flex items-center justify-center">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    Customize Case Coding Layout
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Configure single/multi-select coding groups, shortcuts, and sidebar filters
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close coding layout modal"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 1-Click Templates */}
            <div className="px-5 py-3 border-b border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/60">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                1-Click Investigation Templates
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="text-left rounded-lg border border-zinc-200 bg-white px-3 py-2 hover:border-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-200 transition-colors"
                  >
                    <div className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                      {tpl.name}
                    </div>
                    <div className="text-[10px] text-zinc-500 dark:text-zinc-400 line-clamp-1 mt-0.5">
                      {tpl.description}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Editable Groups */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {draftGroups.map((grp, gi) => (
                <div
                  key={`${gi}-${grp.id ?? "new"}`}
                  className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3 dark:border-zinc-800 dark:bg-zinc-950/70"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <input
                        type="text"
                        value={grp.group_name}
                        onChange={(e) =>
                          updateGroupField(gi, { group_name: e.target.value })
                        }
                        aria-label={`Coding group ${gi + 1} name`}
                        placeholder="Group Name (e.g. Issues)"
                        className="flex-1 h-8 px-2.5 text-xs font-semibold rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                      <div className="inline-flex rounded-md border border-zinc-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
                        <button
                          type="button"
                          onClick={() =>
                            updateGroupField(gi, { selection_mode: "single" })
                          }
                          className={`px-2 py-1 text-[11px] font-medium rounded ${
                            grp.selection_mode === "single"
                              ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
                              : "text-zinc-500 dark:text-zinc-400"
                          }`}
                        >
                          Single
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateGroupField(gi, { selection_mode: "multi" })
                          }
                          className={`px-2 py-1 text-[11px] font-medium rounded ${
                            grp.selection_mode === "multi"
                              ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
                              : "text-zinc-500 dark:text-zinc-400"
                          }`}
                        >
                          Multi
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveGroup(gi, -1)}
                        disabled={gi === 0}
                        aria-label="Move group up"
                        className="p-1.5 rounded border border-zinc-200 bg-white text-zinc-600 disabled:opacity-35 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveGroup(gi, 1)}
                        disabled={gi === draftGroups.length - 1}
                        aria-label="Move group down"
                        className="p-1.5 rounded border border-zinc-200 bg-white text-zinc-600 disabled:opacity-35 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteGroup(gi)}
                        disabled={draftGroups.length <= 1}
                        aria-label={`Delete group ${grp.group_name}`}
                        className="p-1.5 rounded border border-zinc-200 bg-white text-zinc-500 disabled:opacity-35 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Tags list inside group */}
                  <div className="space-y-2">
                    {grp.tags.map((tag, ti) => (
                      <div
                        key={`${ti}-${tag.id}`}
                        className="grid grid-cols-[18px_1fr_110px_68px_32px] items-center gap-2"
                      >
                        <span
                          className={`w-2.5 h-2.5 rounded-full mx-auto ${
                            TAG_COLOR_DOT[tag.color] ?? TAG_COLOR_DOT.zinc
                          }`}
                        />
                        <input
                          type="text"
                          value={tag.label}
                          onChange={(e) =>
                            updateTagInGroup(gi, ti, { label: e.target.value })
                          }
                          aria-label={`Tag label ${gi + 1}-${ti + 1}`}
                          placeholder="Tag label (e.g. Round-Tripping)"
                          className="h-8 px-2.5 text-xs rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                        <select
                          value={tag.color}
                          onChange={(e) =>
                            updateTagInGroup(gi, ti, { color: e.target.value })
                          }
                          aria-label={`Tag color ${gi + 1}-${ti + 1}`}
                          className="h-8 px-2 text-xs rounded-md border border-zinc-200 bg-white text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          {COLOR_OPTIONS.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          maxLength={1}
                          value={tag.shortcut}
                          onChange={(e) =>
                            updateTagInGroup(gi, ti, {
                              shortcut: e.target.value.toUpperCase(),
                            })
                          }
                          aria-label={`Tag shortcut ${gi + 1}-${ti + 1}`}
                          placeholder="Key"
                          title="Single-key shortcut (avoid N)"
                          className="h-8 px-2 text-xs font-mono text-center uppercase rounded-md border border-zinc-200 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        />
                        <button
                          type="button"
                          onClick={() => removeTagFromGroup(gi, ti)}
                          aria-label={`Remove tag ${tag.label || ti + 1}`}
                          className="h-8 w-8 inline-flex items-center justify-center rounded border border-zinc-200 bg-white text-zinc-400 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:text-zinc-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addTagToGroup(gi)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white pt-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Tag
                    </button>
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={addGroup}
                className="w-full h-9 rounded-lg border border-dashed border-zinc-300 text-xs font-medium text-zinc-700 hover:border-zinc-950 hover:text-zinc-950 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-200 dark:hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Coding Group
              </button>

              {error && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                  {error}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 flex items-center justify-between gap-3">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Single-select groups replace peer tags; keyboard shortcuts apply immediately.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  Cancel
                </button>
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="h-8 px-4 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 inline-flex items-center gap-1.5"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  Save Coding Layout
                </motion.button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
