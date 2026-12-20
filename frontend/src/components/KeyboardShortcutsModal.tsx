import { AnimatePresence, motion } from "framer-motion";
import { Keyboard, X } from "lucide-react";
import type { CodingGroupSchema } from "../types";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";

interface KeyboardShortcutsModalProps {
  open: boolean;
  codingGroups: CodingGroupSchema[];
  onClose: () => void;
}

export function KeyboardShortcutsModal({
  open,
  codingGroups,
  onClose,
}: KeyboardShortcutsModalProps) {
  const tagShortcuts = codingGroups.flatMap((g) =>
    g.tags.filter((t) => Boolean(t.shortcut.trim()))
  );

  const coreRows = [
    { key: "↑ / ↓", desc: "Move selection to previous or next message" },
    { key: "⌘K / Ctrl+K", desc: "Focus global search across chats, OCR & transcripts" },
    { key: "C", desc: "Copy formatted court citation for selected message" },
    { key: "N", desc: "Focus Reviewer Notes input for selected message" },
    { key: "Shift + Click", desc: "Select message range for bulk coding or export" },
    { key: "?", desc: "Toggle this keyboard shortcuts reference" },
    { key: "Esc", desc: "Close open overlay, clear bulk selection, or clear search" },
  ];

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
            className="w-full max-w-lg max-h-[85vh] rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Keyboard Shortcuts
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close shortcuts modal"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Navigation &amp; Review
                </div>
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800">
                  {coreRows.map((row) => (
                    <div
                      key={row.key}
                      className="px-3 py-2 flex items-center justify-between gap-4 bg-white dark:bg-zinc-950 first:rounded-t-lg last:rounded-b-lg"
                    >
                      <span className="text-zinc-700 dark:text-zinc-300">{row.desc}</span>
                      <kbd className="px-2 py-0.5 rounded border border-zinc-200 bg-zinc-50 text-[11px] font-mono text-zinc-900 shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
                        {row.key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              {tagShortcuts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Active Matter Coding Keys
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {tagShortcuts.map((t) => (
                      <div
                        key={t.id}
                        className="px-3 py-2 rounded-lg border border-zinc-200 bg-zinc-50/70 flex items-center justify-between gap-2 dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                          {t.label}
                        </span>
                        <kbd className="px-1.5 py-0.5 rounded border border-zinc-200 bg-white text-[10px] font-mono text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
                          {t.shortcut.toUpperCase()}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
