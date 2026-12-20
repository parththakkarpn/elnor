/** Formatting utilities for waiting-time psychology (smoothed ETAs & transfer rates). */

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return "Calculating…";
  }
  const clean = Math.max(0, Math.round(seconds));
  if (clean < 10) return "< 10s left";
  if (clean < 60) return `~${clean}s left`;
  const mins = Math.floor(clean / 60);
  const rem = clean % 60;
  return rem > 0 ? `~${mins}m ${rem}s left` : `~${mins}m left`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return "";
  if (bps >= 1024 * 1024) {
    return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.round(bps / 1024)} KB/s`;
}

export function normalizeActivePercent(value: number, active: boolean): number {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;
  if (!active) return safe;
  return Math.max(3, safe);
}
