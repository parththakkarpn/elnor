import { normalizeActivePercent } from "../utils/progress";

interface ProgressBarProps {
  value: number;
  active?: boolean;
  heightClass?: string;
  className?: string;
}

export function ProgressBar({
  value,
  active = false,
  heightClass = "h-1",
  className = "",
}: ProgressBarProps) {
  const pct = normalizeActivePercent(value, active);
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`w-full ${heightClass} rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden relative ${className}`}
    >
      <div
        className={`h-full rounded-full bg-zinc-950 dark:bg-zinc-100 transition-[width] duration-300 ease-out relative overflow-hidden ${
          active && pct < 100 ? "progress-shimmer" : ""
        }`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
