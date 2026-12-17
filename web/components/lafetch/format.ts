export function fmtDate(iso: string | null | undefined, tz = "Asia/Kolkata"): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString().slice(0, 16).replace("T", " ");
  }
}

export function fmtAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const diff = now - new Date(iso).getTime();
  const future = diff < 0;
  const s = Math.abs(diff) / 1000;
  const v = s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
  return future ? `in ${v}` : `${v} ago`;
}

export const EVENT_LABEL: Record<string, string> = {
  CREATOR_ADDED: "Creator added",
  LINK_DETECTED: "Relay link detected",
  LINK_REMOVED: "Relay link removed",
  LINK_RESTORED: "Relay link restored",
  RELAY_CHANGED: "Relay username changed",
  NOT_ADDED_CONFIRMED: "No Relay link found",
  CHECK_FAILED: "Check failed",
  PROFILE_UNAVAILABLE: "Profile unavailable",
  CHECK_RECOVERED: "Checks recovered",
};

export const EVENT_TONE: Record<string, string> = {
  LINK_DETECTED: "bg-emerald-500",
  LINK_RESTORED: "bg-emerald-500",
  LINK_REMOVED: "bg-red-500",
  RELAY_CHANGED: "bg-sky-500",
  NOT_ADDED_CONFIRMED: "bg-amber-500",
  CHECK_FAILED: "bg-orange-500",
  PROFILE_UNAVAILABLE: "bg-neutral-400",
  CHECK_RECOVERED: "bg-sky-500",
  CREATOR_ADDED: "bg-neutral-400",
};
