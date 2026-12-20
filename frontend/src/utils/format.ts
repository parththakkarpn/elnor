import type { CodingGroupSchema, CodingTagDef, MessageItem } from "../types";

export const CODING_TAGS: { tag: string; shortcut: string; color: string }[] = [
  { tag: "Hot / Key", shortcut: "H", color: "emerald" },
  { tag: "Privileged", shortcut: "P", color: "violet" },
  { tag: "Follow-Up", shortcut: "F", color: "sky" },
];

export const TAG_COLOR_DOT: Record<string, string> = {
  emerald: "bg-emerald-500",
  zinc: "bg-zinc-500",
  stone: "bg-stone-400",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  orange: "bg-orange-500",
  blue: "bg-blue-500",
  violet: "bg-violet-500",
  sky: "bg-sky-500",
};

export const TAG_COLOR_ACTIVE_CLASSES: Record<string, string> = {
  emerald:
    "bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500 dark:text-zinc-950 dark:border-emerald-400",
  zinc: "bg-zinc-900 text-white border-zinc-900 dark:bg-white dark:text-zinc-950 dark:border-white",
  stone:
    "bg-stone-700 text-white border-stone-700 dark:bg-stone-200 dark:text-zinc-950 dark:border-stone-200",
  amber:
    "bg-amber-500 text-zinc-950 border-amber-500 dark:bg-amber-400 dark:text-zinc-950 dark:border-amber-300",
  rose: "bg-rose-600 text-white border-rose-600 dark:bg-rose-500 dark:text-white dark:border-rose-400",
  orange:
    "bg-orange-600 text-white border-orange-600 dark:bg-orange-500 dark:text-zinc-950 dark:border-orange-400",
  blue: "bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:text-white dark:border-blue-400",
  violet:
    "bg-violet-600 text-white border-violet-600 dark:bg-violet-500 dark:text-white dark:border-violet-400",
  sky: "bg-sky-600 text-white border-sky-600 dark:bg-sky-500 dark:text-zinc-950 dark:border-sky-400",
};

export const TAG_BADGE_CLASSES: Record<string, string> = {
  Key: "bg-zinc-900 text-white border-zinc-900 dark:bg-white dark:text-zinc-950 dark:border-white",
  "Hot / Key":
    "bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500 dark:text-zinc-950 dark:border-emerald-400",
  Privileged:
    "bg-zinc-100 text-zinc-900 border-zinc-400 dark:bg-zinc-800 dark:text-zinc-100 dark:border-zinc-500",
  "Follow-Up":
    "bg-white text-zinc-700 border-zinc-300 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700",
};

export function findTagDef(
  label: string,
  groups?: CodingGroupSchema[]
): CodingTagDef | undefined {
  if (!groups) return undefined;
  const clean = label.trim().toLowerCase();
  for (const grp of groups) {
    for (const tag of grp.tags) {
      if (tag.label.trim().toLowerCase() === clean) return tag;
    }
  }
  return undefined;
}

export function getTagBadgeClass(label: string, groups?: CodingGroupSchema[]): string {
  const def = findTagDef(label, groups);
  if (def) {
    return "bg-zinc-900/95 text-white border-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-200";
  }
  return (
    TAG_BADGE_CLASSES[label] ??
    "bg-zinc-100 text-zinc-800 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700"
  );
}

export function getTagDotClass(label: string, groups?: CodingGroupSchema[]): string {
  const def = findTagDef(label, groups);
  if (def && TAG_COLOR_DOT[def.color]) return TAG_COLOR_DOT[def.color];
  if (label === "Key" || label === "Hot / Key") return TAG_COLOR_DOT.emerald;
  if (label === "Privileged") return TAG_COLOR_DOT.violet;
  if (label === "Follow-Up") return TAG_COLOR_DOT.sky;
  return "bg-zinc-400";
}

export function applySchemaTagTransition(
  currentTags: string[],
  targetLabel: string,
  mode: "toggle" | "add" | "remove",
  groups?: CodingGroupSchema[]
): string[] {
  const clean = targetLabel.trim();
  const hasTag = currentTags.includes(clean);
  const shouldAdd = mode === "toggle" ? !hasTag : mode === "add";

  if (!shouldAdd) {
    return currentTags.filter((t) => t !== clean);
  }

  let singleGroupLabels: Set<string> | null = null;
  if (groups) {
    for (const grp of groups) {
      if (grp.selection_mode === "single" && grp.tags.some((t) => t.label === clean)) {
        singleGroupLabels = new Set(grp.tags.map((t) => t.label));
        break;
      }
    }
  }

  if (singleGroupLabels) {
    const filtered = currentTags.filter((t) => !singleGroupLabels!.has(t));
    return [...filtered, clean];
  }

  return hasTag ? currentTags : [...currentTags, clean];
}

export const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST, +05:30)" },
  { value: "UTC", label: "UTC (+00:00)" },
  { value: "America/New_York", label: "America/New_York (EST/EDT)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
];

const PARTICIPANT_DOT_COLORS = [
  "bg-zinc-900 dark:bg-zinc-100",
  "bg-zinc-500 dark:bg-zinc-400",
  "bg-zinc-700 dark:bg-zinc-300",
  "bg-zinc-400 dark:bg-zinc-500",
];

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function getParticipantDotColor(sender: string): string {
  let hash = 0;
  for (let i = 0; i < sender.length; i += 1) {
    hash = (hash * 31 + sender.charCodeAt(i)) | 0;
  }
  return PARTICIPANT_DOT_COLORS[Math.abs(hash) % PARTICIPANT_DOT_COLORS.length];
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function extractDateKey(isoStr: string): string {
  return isoStr.slice(0, 10);
}

export function formatDatePill(dateKey: string): string {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAY_NAMES[dt.getUTCDay()];
  const mon = MONTH_NAMES[month - 1] ?? match[2];
  return `${weekday}, ${String(day).padStart(2, "0")} ${mon} ${year}`;
}

function to12HourClock(hhStr: string, mmStr: string): string {
  const h24 = Number(hhStr);
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mmStr} ${ampm}`;
}

function resolveZoneAbbrev(tzOffset: string): string {
  if (!tzOffset) return "";
  if (tzOffset === "Z") return "UTC";
  if (tzOffset === "+05:30") return "IST";
  return tzOffset;
}

export function formatTimeOnly(isoStr: string): string {
  const match = isoStr.match(/T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return isoStr;
  return to12HourClock(match[1], match[2]);
}

export function formatDateTimeReadable(isoStr: string): string {
  const match = isoStr.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/
  );
  if (!match) return isoStr;
  const [, y, m, d, hh, mm, , tz = ""] = match;
  const mon = MONTH_NAMES[Number(m) - 1] ?? m;
  const clock12 = to12HourClock(hh, mm);
  const tzLabel = resolveZoneAbbrev(tz);
  return `${mon} ${d}, ${y} · ${clock12}${tzLabel ? ` ${tzLabel}` : ""}`;
}

export function formatUtcInTimezone(utcIsoStr: string, timeZone?: string): string {
  if (!timeZone || timeZone.toUpperCase() === "UTC") {
    return formatDateTimeReadable(utcIsoStr);
  }
  const dt = new Date(utcIsoStr);
  if (Number.isNaN(dt.getTime())) {
    return formatDateTimeReadable(utcIsoStr);
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).formatToParts(dt);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    let tzName = map.timeZoneName ?? timeZone;
    if (tzName === "GMT+5:30" || timeZone === "Asia/Kolkata") tzName = "IST";
    const dp = (map.dayPeriod ?? "").toUpperCase();
    return `${map.month} ${map.day}, ${map.year} · ${map.hour}:${map.minute} ${dp} ${tzName}`.trim();
  } catch {
    return formatDateTimeReadable(utcIsoStr);
  }
}

export function isImageAttachment(mime: string | null, name: string | null): boolean {
  if (mime && mime.startsWith("image/")) return true;
  if (!name) return false;
  return /\.(png|jpe?g|webp|gif)$/i.test(name);
}

export function isAudioAttachment(mime: string | null, name: string | null): boolean {
  if (mime && mime.startsWith("audio/")) return true;
  if (!name) return false;
  return /\.(opus|ogg|m4a|mp3|wav)$/i.test(name);
}

export function extractSearchTerms(query: string): string[] {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const raw = cleaned.match(/"[^"]+"|\S+/g) ?? [];
  return Array.from(
    new Set(
      raw
        .map((token) => token.replace(/^["']|["']$/g, "").trim())
        .filter((token) => token.length > 0 && !/^(AND|OR|NOT)$/i.test(token))
    )
  );
}

export function isOcrSupportedAttachment(mime: string | null, name: string | null): boolean {
  if (isImageAttachment(mime, name)) return true;
  if (mime === "application/pdf") return true;
  if (!name) return false;
  return /\.(png|jpe?g|webp|bmp|tiff|pdf)$/i.test(name);
}

export function formatCourtCitation(msg: MessageItem, timezone = ""): string {
  const m = msg.timestamp_local.match(
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})?$/
  );
  let localStamp = msg.timestamp_local;
  if (m) {
    const tzPart = m[3] ?? "";
    const abbrev =
      resolveZoneAbbrev(tzPart) || (timezone === "Asia/Kolkata" ? "IST" : timezone || "LOCAL");
    localStamp = `${m[1]} ${m[2]} ${abbrev}`.trim();
  }
  const sha = msg.attachment_sha256 || "none";
  const srcLabel = msg.source_label || msg.source_platform || "Source";
  const excerptRaw =
    msg.body ||
    msg.transcript_en ||
    msg.transcript ||
    msg.ocr_text ||
    msg.attachment_name ||
    "";
  const excerpt = excerptRaw.replace(/\s+/g, " ").trim().slice(0, 180);
  return `[MSG #${msg.seq_num} | ${localStamp} | ${msg.timestamp_utc} | ${msg.sender} | ${srcLabel} | SHA-256: ${sha}] "${excerpt}"`;
}
