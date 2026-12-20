import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { getCaseManifest } from "../api/client";
import type { ManifestResponse } from "../types";
import { formatBytes, formatUtcInTimezone } from "../utils/format";
import { MODAL_CARD_TRANSITION, MODAL_OVERLAY_TRANSITION } from "../utils/motion";

interface ManifestModalProps {
  open: boolean;
  caseId: string | null;
  timezone?: string;
  onClose: () => void;
}

export function ManifestModal({ open, caseId, timezone, onClose }: ManifestModalProps) {
  const [manifest, setManifest] = useState<ManifestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !caseId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getCaseManifest(caseId)
      .then((res) => {
        if (!cancelled) setManifest(res);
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

  const copyDigest = async (key: string, digest: string) => {
    try {
      await navigator.clipboard.writeText(digest);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Ignore clipboard failures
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
            className="w-full max-w-4xl max-h-[85vh] rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col overflow-hidden dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400 flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    Chain of Custody & SHA-256 Hash Manifest
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Cryptographic digests computed upon intake for BSA 2023 s.63 & FRE 902(14)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close hash manifest modal"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {loading ? (
                <p className="text-xs text-zinc-500 py-8 text-center">Loading SHA-256 manifest…</p>
              ) : error ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  {error}
                </div>
              ) : manifest ? (
                <>
                  {/* Source Archives */}
                  <div className="space-y-2.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      Preserved Source Archives ({manifest.sources.length})
                    </span>
                    {manifest.sources.map((src) => (
                      <div
                        key={src.id}
                        className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" />
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              {src.label}
                            </span>
                            <span className="text-[11px] font-mono text-zinc-500">
                              {src.source_filename} ({formatBytes(src.source_size_bytes)})
                            </span>
                          </div>
                          <span className="text-[11px] font-mono text-zinc-400">
                            {src.custodian_name || "Unassigned"} ·{" "}
                            {formatUtcInTimezone(src.ingested_utc, timezone)} ({src.ingested_utc})
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded bg-white border border-zinc-200 px-2.5 py-1.5 dark:bg-zinc-900 dark:border-zinc-800">
                          <code className="text-[11px] font-mono text-zinc-800 dark:text-zinc-200 break-all">
                            {src.source_sha256}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyDigest(`src-${src.id}`, src.source_sha256)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 shrink-0"
                          >
                            {copiedKey === `src-${src.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedKey === `src-${src.id}` ? "Copied" : "Copy"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Extracted Files Table */}
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-400">
                          <th className="py-2.5 px-3">Chat Source</th>
                          <th className="py-2.5 px-3">Extracted File</th>
                          <th className="py-2.5 px-3 text-right">Size</th>
                          <th className="py-2.5 px-3">SHA-256 Digest</th>
                          <th className="py-2.5 px-2 text-right" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                        {manifest.files.map((f) => (
                          <tr
                            key={f.id}
                            className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40"
                          >
                            <td className="py-2 px-3 text-[11px] text-zinc-600 dark:text-zinc-400">
                              {f.source_label}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                              {f.relative_path}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[11px] text-zinc-600 dark:text-zinc-300">
                              {formatBytes(f.size_bytes)}
                            </td>
                            <td className="py-2 px-3 font-mono text-[10px] text-zinc-600 dark:text-zinc-300 break-all">
                              {f.sha256}
                            </td>
                            <td className="py-2 px-2 text-right">
                              <button
                                type="button"
                                onClick={() => copyDigest(String(f.id), f.sha256)}
                                aria-label={`Copy SHA-256 for ${f.filename}`}
                                className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                              >
                                {copiedKey === String(f.id) ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
