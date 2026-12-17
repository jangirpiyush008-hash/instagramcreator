"use client";

import { cn } from "@/web/lib/cn";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { btn, field } from "./ui";

export function CreatorEditor({ id, displayName, notes }: { id: string; displayName: string | null; notes: string | null }) {
  const router = useRouter();
  const [name, setName] = useState(displayName ?? "");
  const [note, setNote] = useState(notes ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    const res = await fetch(`/api/la-fetch/creators/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ display_name: name || null, notes: note || null }) });
    setMsg(res.ok ? "Saved" : "Save failed");
    router.refresh();
  }
  async function archive() {
    if (!confirm("Stop monitoring this creator? History is kept.")) return;
    await fetch(`/api/la-fetch/creators/${id}`, { method: "DELETE" });
    router.push("/la-fetch/creators");
    router.refresh();
  }
  return (
    <div className="space-y-2">
      <label className="text-xs font-medium" htmlFor="ce-name">Creator name</label>
      <input id="ce-name" className={field} value={name} onChange={(e) => setName(e.target.value)} />
      <label className="text-xs font-medium" htmlFor="ce-notes">Notes</label>
      <textarea id="ce-notes" className={cn(field, "h-20 py-2")} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2 items-center">
        <button type="button" className={btn.outline} onClick={save}>Save</button>
        <button type="button" className={btn.danger + " h-9"} onClick={archive}>Stop monitoring</button>
        {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
      </div>
    </div>
  );
}
