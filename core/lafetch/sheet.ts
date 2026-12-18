// Google Sheet → creator list sync.
//
// The sheet is read as CSV through Google's public export URL, so no
// Google API key or OAuth is needed: the sheet only has to be shared as
// "Anyone with the link → Viewer" (or published to the web). Rows are
// parsed with the same rules as a CSV import, and only usernames that are
// not already monitored are added. Removing a row from the sheet never
// deletes a creator or its history.

import { parseCsv, rowsFromTable, type ImportInputRow } from "./import";

export const SHEET_SYNC_MINUTES = 10;

const SHEET_ID_RE = /\/spreadsheets\/d\/(e\/)?([a-zA-Z0-9_-]{20,})/;

/** Turn any Google Sheets link (edit, share, published) into a CSV export URL. */
export function sheetCsvUrl(input: string): { url: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return { error: "Paste the full Google Sheets link (https://docs.google.com/spreadsheets/…)" };
  }
  if (u.protocol !== "https:" || u.hostname !== "docs.google.com") {
    return { error: "Only docs.google.com/spreadsheets links are supported" };
  }
  const m = SHEET_ID_RE.exec(u.pathname);
  if (!m) return { error: "That doesn't look like a Google Sheets link" };
  const published = !!m[1];
  const id = m[2]!;
  const gid = u.searchParams.get("gid") ?? /(?:^|[#&])gid=(\d+)/.exec(u.hash)?.[1] ?? null;
  if (published) {
    // "File → Share → Publish to web" links: /spreadsheets/d/e/<id>/pub…
    const q = new URLSearchParams({ output: "csv" });
    if (gid) q.set("gid", gid);
    return { url: `https://docs.google.com/spreadsheets/d/e/${id}/pub?${q}` };
  }
  return { url: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}` };
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Download the sheet and return its rows as import input rows. */
export async function fetchSheetRows(sheetUrl: string, fetchImpl: FetchLike = fetch): Promise<ImportInputRow[]> {
  const conv = sheetCsvUrl(sheetUrl);
  if ("error" in conv) throw new Error(conv.error);
  const res = await fetchImpl(conv.url, { redirect: "follow", headers: { accept: "text/csv" }, signal: AbortSignal.timeout(20_000) });
  const type = res.headers.get("content-type") ?? "";
  if (res.status === 401 || res.status === 403 || res.status === 404 || type.includes("text/html")) {
    throw new Error("Can't read the sheet — in Google Sheets click Share → General access → \"Anyone with the link\" → Viewer");
  }
  if (!res.ok) throw new Error(`Google Sheets returned HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > 5_000_000) throw new Error("Sheet is too large (over 5 MB)");
  const table = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  const rows = rowsFromTable(table);
  // An unrecognised title row ("Creators", "List") would otherwise be read
  // as a username: drop it when the rows below are clearly profile links.
  const looksLikeRef = (v: string) => /instagram\.com\/|^@/i.test(v.trim());
  const first = table[0] ?? [];
  if (rows.length > 0 && !first.some(looksLikeRef) && table.slice(1).some((r) => r.some(looksLikeRef)) && rows[0]!.input === (first.find((c) => c.trim()) ?? "").trim()) {
    rows.shift();
  }
  return rows.slice(0, 5000);
}
