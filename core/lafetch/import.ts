// Parse pasted Instagram URLs / handles / CSV rows into normalized
// creator import rows, with validation + duplicate detection.

export interface ImportInputRow {
  /** Raw value: a profile URL, @handle or bare username */
  input: string;
  displayName?: string;
  notes?: string;
}

export type ImportRowStatus = "ready" | "duplicate_in_file" | "already_monitored" | "invalid";

export interface ImportPreviewRow {
  input: string;
  instagramUsername: string | null;
  profileUrl: string | null;
  displayName?: string;
  notes?: string;
  status: ImportRowStatus;
  error?: string;
}

const IG_HANDLE_RE = /^[a-z0-9._]{1,30}$/;

// Paths that look like a username but are Instagram pages, not profiles.
const RESERVED = new Set([
  "p", "reel", "reels", "tv", "explore", "stories", "s", "accounts",
  "direct", "about", "web", "developer", "legal", "challenge", "privacy",
]);

export function profileUrlFor(username: string): string {
  return `https://www.instagram.com/${username}/`;
}

/**
 * Normalize one Instagram reference to a lowercase username.
 * Accepts: https://www.instagram.com/name, instagram.com/name/?hl=en,
 * @name, name. Returns an error string for anything else.
 */
export function parseInstagramRef(raw: string): { username: string } | { error: string } {
  let s = (raw ?? "").trim().replace(/^["']|["']$/g, "").trim();
  if (!s) return { error: "Empty value" };

  const urlMatch = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/(.*)$/i);
  if (urlMatch) {
    const path = (urlMatch[1] ?? "").split(/[?#]/)[0] ?? "";
    const seg = path.split("/").filter(Boolean)[0] ?? "";
    if (!seg) return { error: "URL has no username" };
    if (RESERVED.has(seg.toLowerCase())) {
      return { error: "This is a post/reel/story URL, not a profile URL" };
    }
    s = seg;
  } else if (/^https?:\/\//i.test(s) || /\.(com|net|org|io|in)\b/i.test(s)) {
    return { error: "Not an Instagram URL" };
  }

  s = s.replace(/^@/, "").toLowerCase();
  if (!IG_HANDLE_RE.test(s)) return { error: "Invalid Instagram username" };
  if (s.startsWith(".") || s.endsWith(".") || s.includes("..")) {
    return { error: "Invalid Instagram username" };
  }
  if (RESERVED.has(s)) return { error: "Reserved Instagram path, not a username" };
  return { username: s };
}

/** Split a pasted block (newlines, commas, spaces) into raw values. */
export function splitPasted(text: string): string[] {
  return text
    .split(/[\n\r,;\t ]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

const URL_HEADERS = ["instagram", "instagram_url", "url", "profile", "profile_url", "link", "username", "handle", "instagram_username"];
const NAME_HEADERS = ["name", "creator", "creator_name", "full_name", "display_name"];
const NOTES_HEADERS = ["notes", "note", "comment", "comments"];

/**
 * Turn a table (CSV or Excel rows) into import input rows. If the first
 * row has a recognisable header we use it; otherwise every cell that
 * parses as an Instagram reference becomes a row.
 */
export function rowsFromTable(table: string[][]): ImportInputRow[] {
  if (table.length === 0) return [];
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  let urlIdx = header.findIndex((h) => URL_HEADERS.includes(h));
  // Looser match for headers like "Instagram Link" or "IG handle".
  if (urlIdx < 0) urlIdx = header.findIndex((h) => /instagram|^ig_|_ig$|^ig$|handle|username|profile/.test(h));
  if (urlIdx >= 0) {
    const nameIdx = header.findIndex((h) => NAME_HEADERS.includes(h));
    const notesIdx = header.findIndex((h) => NOTES_HEADERS.includes(h));
    return table.slice(1).flatMap((r) => {
      const input = (r[urlIdx] ?? "").trim();
      if (!input) return [];
      return [{
        input,
        displayName: nameIdx >= 0 ? (r[nameIdx] ?? "").trim() || undefined : undefined,
        notes: notesIdx >= 0 ? (r[notesIdx] ?? "").trim() || undefined : undefined,
      }];
    });
  }
  // Headerless: take the first cell of each row that looks like an IG ref.
  return table.flatMap((r) => {
    const cell = r.find((v) => "username" in parseInstagramRef(v));
    return cell ? [{ input: cell.trim() }] : r[0]?.trim() ? [{ input: r[0].trim() }] : [];
  });
}

/** Build the import preview: normalize, validate, de-duplicate. */
export function buildImportPreview(
  rows: ImportInputRow[],
  existingUsernames: Iterable<string>,
): ImportPreviewRow[] {
  const existing = new Set([...existingUsernames].map((u) => u.toLowerCase()));
  const seen = new Set<string>();
  return rows.map((r) => {
    const parsed = parseInstagramRef(r.input);
    if ("error" in parsed) {
      return { input: r.input, instagramUsername: null, profileUrl: null, status: "invalid", error: parsed.error, displayName: r.displayName, notes: r.notes };
    }
    const u = parsed.username;
    const base = { input: r.input, instagramUsername: u, profileUrl: profileUrlFor(u), displayName: r.displayName, notes: r.notes };
    if (seen.has(u)) return { ...base, status: "duplicate_in_file" as const, error: "Duplicate in this import" };
    seen.add(u);
    if (existing.has(u)) return { ...base, status: "already_monitored" as const, error: "Already being monitored" };
    return { ...base, status: "ready" as const };
  });
}
