"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { parseCsv, rowsFromTable, splitPasted, type ImportInputRow, type ImportPreviewRow } from "@/core/lafetch/import";
import { btn, field } from "./ui";

type Tab = "paste" | "file" | "single";

const STATUS_TEXT: Record<ImportPreviewRow["status"], string> = {
  ready: "Ready",
  duplicate_in_file: "Duplicate in list",
  already_monitored: "Already monitored",
  invalid: "Invalid",
};

export function ImportPanel({ initialTab = "paste", onClose }: { initialTab?: Tab; onClose?: () => void }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [text, setText] = useState("");
  const [single, setSingle] = useState({ input: "", displayName: "", notes: "" });
  const [rows, setRows] = useState<ImportInputRow[] | null>(null);
  const [preview, setPreview] = useState<ImportPreviewRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  async function requestPreview(input: ImportInputRow[]) {
    setMsg(null);
    if (input.length === 0) {
      setMsg("Nothing to import — no Instagram profiles found.");
      return;
    }
    if (input.length > 5000) {
      setMsg("Maximum 5,000 creators per import.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/la-fetch/creators", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows: input, preview: true }) });
      const body = (await res.json()) as { ok: boolean; preview?: ImportPreviewRow[]; error?: string };
      if (!body.ok) setMsg(body.error ?? "Preview failed");
      else {
        setRows(input);
        setPreview(body.preview ?? []);
      }
    } catch {
      setMsg("Network error");
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File) {
    setFileName(file.name);
    setPreview(null);
    try {
      let table: string[][];
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const readXlsxFile = (await import("read-excel-file")).default;
        const raw = await readXlsxFile(file);
        table = raw.map((r) => r.map((cell) => (cell === null || cell === undefined ? "" : String(cell))));
      } else {
        table = parseCsv(await file.text());
      }
      await requestPreview(rowsFromTable(table));
    } catch {
      setMsg("Could not read that file. Use .csv or .xlsx with a column of Instagram URLs or usernames.");
    }
  }

  async function confirmImport() {
    if (!rows) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/la-fetch/creators", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows }) });
      const body = (await res.json()) as { ok: boolean; imported?: number; skipped?: number; error?: string };
      if (!body.ok) setMsg(body.error ?? "Import failed");
      else {
        setMsg(`Added ${body.imported} creator${body.imported === 1 ? "" : "s"}${body.skipped ? `, skipped ${body.skipped}` : ""}. Checking their bios now — you'll get an email with who has the Relay link.`);
        setPreview(null);
        setRows(null);
        setText("");
        setSingle({ input: "", displayName: "", notes: "" });
        router.refresh();
      }
    } catch {
      setMsg("Network error");
    } finally {
      setBusy(false);
    }
  }

  const readyCount = preview?.filter((p) => p.status === "ready").length ?? 0;

  return (
    <div className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-border p-1 text-sm">
          {([
            ["paste", "Paste URLs"],
            ["file", "CSV / Excel"],
            ["single", "Single creator"],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => { setTab(id); setPreview(null); setMsg(null); }} className={"px-3 py-1 rounded-full " + (tab === id ? "bg-primary text-primary-foreground" : "text-foreground/70 hover:text-foreground")}>
              {label}
            </button>
          ))}
        </div>
        {onClose && <button type="button" className={btn.ghost} onClick={onClose} aria-label="Close">✕</button>}
      </div>

      {tab === "paste" && (
        <div className="space-y-2">
          <label htmlFor="lf-paste" className="text-sm font-medium">Instagram profile URLs or @usernames — one per line, or comma separated</label>
          <textarea id="lf-paste" value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder={"https://www.instagram.com/ujjwall_sharma1\nhttps://instagram.com/lowkey.sukku\n@xbhinav"} className="w-full rounded-md border border-input bg-background p-3 text-sm font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <button type="button" className={btn.primary} disabled={busy || !text.trim()} onClick={() => requestPreview(splitPasted(text).map((input) => ({ input })))}>
            {busy ? "Validating…" : "Preview import"}
          </button>
        </div>
      )}

      {tab === "file" && (
        <div className="space-y-2">
          <label className="text-sm font-medium block">Upload .csv or .xlsx</label>
          <p className="text-xs text-muted-foreground">Use a column named <code>instagram</code>, <code>url</code> or <code>username</code>. Optional columns: <code>name</code>, <code>notes</code>. Without headers, the first column is used.</p>
          <input type="file" accept=".csv,.xlsx,.xls,text/csv" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} className="block text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-sm" />
          {fileName && <p className="text-xs text-muted-foreground">{fileName}</p>}
        </div>
      )}

      {tab === "single" && (
        <form className="grid sm:grid-cols-3 gap-3" onSubmit={(e) => { e.preventDefault(); requestPreview([{ input: single.input, displayName: single.displayName || undefined, notes: single.notes || undefined }]); }}>
          <div className="sm:col-span-3">
            <label htmlFor="lf-single" className="text-sm font-medium">Instagram URL or username</label>
            <input id="lf-single" required value={single.input} onChange={(e) => setSingle({ ...single, input: e.target.value })} placeholder="https://www.instagram.com/ujjwall_sharma1" className={field} />
          </div>
          <div>
            <label htmlFor="lf-name" className="text-sm font-medium">Creator name (optional)</label>
            <input id="lf-name" value={single.displayName} onChange={(e) => setSingle({ ...single, displayName: e.target.value })} className={field} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="lf-notes" className="text-sm font-medium">Notes (optional)</label>
            <input id="lf-notes" value={single.notes} onChange={(e) => setSingle({ ...single, notes: e.target.value })} className={field} />
          </div>
          <div><button type="submit" className={btn.primary} disabled={busy || !single.input.trim()}>Preview</button></div>
        </form>
      )}

      {msg && <p className="text-sm" role="status">{msg}</p>}

      {preview && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm"><strong>{readyCount}</strong> ready to import · {preview.length - readyCount} skipped</p>
            <button type="button" className={btn.primary} disabled={busy || readyCount === 0} onClick={confirmImport}>
              {busy ? "Importing…" : `Import ${readyCount} creator${readyCount === 1 ? "" : "s"}`}
            </button>
          </div>
          <div className="max-h-80 overflow-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase tracking-wider text-muted-foreground sticky top-0">
                <tr><th className="p-2">Instagram username</th><th className="p-2">Profile URL</th><th className="p-2">Status</th><th className="p-2">Note</th></tr>
              </thead>
              <tbody>
                {preview.map((p, i) => (
                  <tr key={i} className="border-t border-border">
                    <td className="p-2 font-medium">{p.instagramUsername ? `@${p.instagramUsername}` : <span className="text-muted-foreground">{p.input}</span>}</td>
                    <td className="p-2 text-muted-foreground truncate max-w-[260px]">{p.profileUrl ?? "—"}</td>
                    <td className={"p-2 whitespace-nowrap " + (p.status === "ready" ? "text-emerald-600" : p.status === "invalid" ? "text-red-600" : "text-amber-600")}>{STATUS_TEXT[p.status]}</td>
                    <td className="p-2 text-xs text-muted-foreground">{p.error ?? p.displayName ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
