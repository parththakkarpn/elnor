import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { getCaseExceptions } from "../api/client";
import type { ExceptionRecord } from "../types";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";

interface ExceptionsModalProps {
  open: boolean;
  caseId: string | null;
  onClose: () => void;
  onJumpToMsg: (evidenceSourceId: string, seqNum: number) => void;
}

export function ExceptionsModal({
  open,
  caseId,
  onClose,
  onJumpToMsg,
}: ExceptionsModalProps) {
  const [exceptions, setExceptions] = useState<ExceptionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !caseId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getCaseExceptions(caseId)
      .then((res) => {
        if (!cancelled) setExceptions(res);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, caseId]);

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
            className="w-full max-w-3xl max-h-[82vh] rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    Forensic Exceptions Center
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Zero-silent-drop audit log across all ingested chat sources
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close exceptions modal"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {loading ? (
                <p className="text-xs text-zinc-500 py-8 text-center">Loading exception log…</p>
              ) : error ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  {error}
                </div>
              ) : exceptions.length === 0 ? (
                <div className="py-10 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    No processing exceptions logged.
                  </p>
                  <p className="text-xs text-zinc-500 mt-1">
                    Every referenced attachment and timestamp resolved cleanly.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {exceptions.map((ex) => (
                    <div
                      key={ex.id}
                      className="rounded-lg border border-amber-200 bg-amber-50/50 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/25"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700">
                            {ex.code}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white border border-zinc-200 text-zinc-600 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300">
                            {ex.source_label}
                          </span>
                          {ex.filename && (
                            <code className="text-[11px] font-mono text-zinc-900 dark:text-zinc-100">
                              {ex.filename}
                            </code>
                          )}
                        </div>
                        {ex.message_seq !== null && (
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToMsg(ex.evidence_source_id, ex.message_seq!);
                              onClose();
                            }}
                            className="text-[11px] font-medium text-zinc-900 hover:underline dark:text-zinc-100 font-mono"
                          >
                            Jump to Msg #{ex.message_seq} →
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-zinc-700 dark:text-zinc-200">{ex.detail}</p>
                      {ex.raw_line && (
                        <pre className="mt-2 rounded bg-white/90 border border-amber-200/80 p-2 text-[10px] font-mono text-zinc-600 whitespace-pre-wrap break-words dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400">
                          {ex.raw_line}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
