"use client";

import { cn } from "@/web/lib/cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState } from "react";
import { BioPreviewLoader } from "./BioPreview";
import type { CreatorStatus, MonitoredCreator } from "@/core/lafetch/types";
import { CheckButton } from "./CheckButton";
import { fmtAgo } from "./format";
import { StatusBadge, STATUS_LABEL, btn, field } from "./ui";

type Row = MonitoredCreator;

export function CreatorsTable({ creators, canEdit, showStatusFilter = true, initialStatus = "", mode = "all" }: { creators: Row[]; canEdit: boolean; showStatusFilter?: boolean; initialStatus?: string; mode?: "all" | "active" | "removed" | "not-added" }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(initialStatus);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const togglePreview = (id: string) => setOpen((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^@/, "");
    return creators.filter((c) =>
      (!status || c.status === status) &&
      (!s || c.instagram_username.includes(s) || (c.display_name ?? "").toLowerCase().includes(s) || (c.lafetch_username ?? c.previous_lafetch_username ?? "").toLowerCase().includes(s)),
    );
  }, [creators, q, status]);

  const allSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));
  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(filtered.map((c) => c.id)));
  }
  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  async function archiveSelected() {
    if (!confirm(`Stop monitoring ${selected.size} creator(s)? Their history is kept.`)) return;
    setBusy(true);
    for (const id of selected) await fetch(`/api/la-fetch/creators/${id}`, { method: "DELETE" });
    setSelected(new Set());
    setBusy(false);
    router.refresh();
  }

  function exportCsv() {
    const header = ["instagram_username", "profile_url", "creator_name", "status", "lafetch_username", "relay_url", "first_detected_at", "last_confirmed_at", "last_checked_at", "removed_at", "restored_at"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [header.join(","), ...filtered.map((c) => [c.instagram_username, c.profile_url, c.display_name, c.status, c.lafetch_username ?? c.previous_lafetch_username, c.relay_url ?? c.previous_relay_url, c.first_detected_at, c.last_confirmed_at, c.last_checked_at, c.removed_at, c.restored_at].map(esc).join(","))];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `lafetch-creators-${mode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-2 p-3 border-b border-border">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Instagram or LaFetch username…" className={cn(field, "max-w-xs")} aria-label="Search creators" />
        {showStatusFilter && (
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={cn(field, "w-auto")} aria-label="Filter by status">
            <option value="">All statuses</option>
            {(Object.keys(STATUS_LABEL) as CreatorStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        )}
        <span className="text-xs text-muted-foreground">{filtered.length} creator{filtered.length === 1 ? "" : "s"}</span>
        <div className="ml-auto flex flex-wrap gap-2">
          {canEdit && selected.size > 0 && (
            <>
              <CheckButton ids={[...selected]} label={`Check ${selected.size} now`} />
              <button type="button" className={btn.danger + " h-9"} disabled={busy} onClick={archiveSelected}>Stop monitoring</button>
            </>
          )}
          <button type="button" className={btn.outline} onClick={exportCsv} disabled={filtered.length === 0}>Export CSV</button>
        </div>
      </div>
      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground p-8 text-center">No creators here yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground">
              <tr className="border-b border-border">
                {canEdit && <th className="p-3 w-8"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all" /></th>}
                <th className="p-3">Creator</th>
                <th className="p-3">Status</th>
                <th className="p-3">LaFetch username</th>
                <th className="p-3 hidden lg:table-cell">{mode === "removed" ? "Removed" : mode === "not-added" ? "Added" : "Last confirmed"}</th>
                <th className="p-3 hidden md:table-cell">Last checked</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const relayUser = c.lafetch_username ?? c.previous_lafetch_username;
                const relayUrl = c.relay_url ?? c.previous_relay_url;
                const dateCol = mode === "removed" ? c.removed_at : mode === "not-added" ? c.not_added_since : c.last_confirmed_at;
                return (
                  <Fragment key={c.id}>
                  <tr className="border-b border-border last:border-0 hover:bg-muted/30">
                    {canEdit && <td className="p-3"><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select @${c.instagram_username}`} /></td>}
                    <td className="p-3">
                      <Link href={`/la-fetch/creators/${c.id}`} className="font-medium hover:underline">@{c.instagram_username}</Link>
                      {c.display_name && <div className="text-xs text-muted-foreground">{c.display_name}</div>}
                    </td>
                    <td className="p-3">{c.status === "CHECK_FAILED" && (c.last_error ?? "").startsWith("Only the first bio link") ? (
                      <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300" title={c.last_error ?? ""}>Relay not first link</span>
                    ) : <StatusBadge status={c.status} />}{c.status === "CHECK_FAILED" && c.last_error && !c.last_error.startsWith("Only the first bio link") && <div className="text-[11px] text-muted-foreground mt-1 max-w-[220px] truncate" title={c.last_error}>{c.last_error}</div>}</td>
                    <td className="p-3">
                      {relayUser ? (
                        <a href={relayUrl ?? "#"} target="_blank" rel="noopener noreferrer" className={"hover:underline " + (c.lafetch_username ? "" : "line-through text-muted-foreground")}>{relayUser}</a>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="p-3 hidden lg:table-cell text-muted-foreground whitespace-nowrap">{fmtAgo(dateCol)}</td>
                    <td className="p-3 hidden md:table-cell text-muted-foreground whitespace-nowrap">{fmtAgo(c.last_checked_at)}</td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <button type="button" className={btn.ghost} onClick={() => togglePreview(c.id)} aria-expanded={open.has(c.id)}>{open.has(c.id) ? "Hide preview" : "Preview"}</button>
                      {canEdit && <CheckButton ids={[c.id]} label="Check" className={btn.ghost} />}
                    </td>
                  </tr>
                  {open.has(c.id) && (
                    <tr className="border-b border-border bg-muted/20">
                      <td colSpan={canEdit ? 7 : 6} className="p-4"><BioPreviewLoader id={c.id} username={c.instagram_username} displayName={c.display_name} /></td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
