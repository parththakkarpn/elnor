import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, X } from "lucide-react";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";

interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  itemName: string;
  description?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDeleteModal({
  open,
  title,
  itemName,
  description,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MODAL_OVERLAY_TRANSITION}
          className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!busy) onCancel();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={MODAL_CARD_TRANSITION}
            className="w-full max-w-md rounded-xl border border-zinc-200 bg-white shadow-2xl overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {title}
                </h2>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                aria-label="Cancel removal"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-2.5 text-xs">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                Remove <span className="font-mono">{itemName}</span>?
              </p>
              <p className="text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {description ||
                  "Only Elnor's local working database entry and extracted cache will be removed. Your original source ZIP archives on disk remain completely untouched."}
              </p>
            </div>

            <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="h-8 px-3.5 rounded-md text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onConfirm}
                className="h-8 px-3.5 rounded-md text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {busy ? "Removing…" : "Remove from Elnor"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
