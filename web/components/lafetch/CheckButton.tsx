"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btn } from "./ui";

type DrainResult = { ticks: number; checked: number; failed: number; stoppedBy: "done" | "budget" | "rate_limit" | "locked" };

export function CheckButton({ ids, all, label = "Check now", className, disabled }: { ids?: string[]; all?: boolean; label?: string; className?: string; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/la-fetch/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(all ? { all: true } : { ids }) });
      const body = (await res.json()) as { ok: boolean; error?: string; result?: DrainResult };
      if (!body.ok) setMsg(body.error ?? "Failed");
      else if (body.result) {
        const r = body.result;
        const failed = r.failed ? ` (${r.failed} need attention)` : "";
        setMsg(
          r.stoppedBy === "locked" && r.checked === 0 ? "Another check is running; these are queued and will run in a moment"
          : r.stoppedBy === "rate_limit" ? `Checked ${r.checked}${failed}. Instagram rate limit reached; the rest run automatically later`
          : r.stoppedBy === "budget" ? `Checked ${r.checked}${failed}. The rest continue in the background`
          : `Checked ${r.checked}${failed}`,
        );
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
