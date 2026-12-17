"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btn } from "./ui";

type TickResult = { ok?: boolean; skipped?: string; check?: { checked: number; succeeded: number; failed: number; rateLimited: boolean } };

export function CheckButton({ ids, all, label = "Check now", className, disabled }: { ids?: string[]; all?: boolean; label?: string; className?: string; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/la-fetch/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(all ? { all: true } : { ids }) });
      const body = (await res.json()) as { ok: boolean; error?: string; result?: TickResult };
      if (!body.ok) setMsg(body.error ?? "Failed");
      else if (body.result?.skipped) setMsg(`Queued — ${body.result.skipped.toLowerCase()}`);
      else if (body.result?.check) {
        const c = body.result.check;
        setMsg(`Checked ${c.checked}${c.failed ? ` (${c.failed} failed)` : ""}${c.rateLimited ? " — provider rate limit, rest queued" : all ? " — remaining creators run in the background" : ""}`);
      } else setMsg("Queued for the next run");
      router.refresh();
    } catch {
      setMsg("Network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={run} disabled={busy || disabled} className={className ?? btn.outline}>
        {busy ? "Checking…" : label}
      </button>
      {msg && <span className="text-xs text-muted-foreground" role="status">{msg}</span>}
    </span>
  );
}
