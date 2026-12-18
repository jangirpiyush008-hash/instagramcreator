"use client";

import { useEffect, useState } from "react";
import { detectRelayLinks } from "@/core/lafetch/relay";
import { cn } from "@/web/lib/cn";
import { fmtAgo } from "./format";

export interface BioSnapshot {
  bio_excerpt: string | null;
  links: string[];
  checked_at: string;
  provider: string | null;
  outcome: string;
  error?: string | null;
}

const URLISH = /((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/gi;

function isRelay(text: string) {
  return detectRelayLinks([text]).length > 0;
}

function prettyLink(u: string) {
  return u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/** The bio as Instagram shows it, with any LaFetch Relay link highlighted. */
function BioText({ text }: { text: string }) {
  const parts = text.split(URLISH);
  return (
    <p className="whitespace-pre-line break-words text-sm leading-snug">
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <span key={i} className={isRelay(p) ? "rounded bg-emerald-500/20 px-1 font-semibold text-emerald-700 dark:text-emerald-300" : "text-sky-700 dark:text-sky-300"}>{p}</span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

/** Instagram-style profile header built from the last successful check. */
export function BioPreviewCard({ username, displayName, snapshot }: { username: string; displayName?: string | null; snapshot: BioSnapshot | null }) {
  const igUrl = `https://www.instagram.com/${username}/`;
  if (!snapshot) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
        No successful check yet, so there is no bio to preview.{" "}
        <a href={igUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Open @{username} on Instagram ↗</a>
      </div>
    );
  }
  const bio = snapshot.bio_excerpt ?? "";
  const links = [...new Set(snapshot.links)];
  const found = isRelay(bio) || links.some(isRelay);
  return (
    <div className="max-w-md rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex items-center gap-3">
        <div className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-gradient-ig p-[2px]">
          <div className="grid h-full w-full place-items-center rounded-full bg-card text-lg font-semibold">{(displayName || username).slice(0, 1).toUpperCase()}</div>
        </div>
        <div className="min-w-0">
          <div className="truncate font-semibold">{username}</div>
          {displayName && <div className="truncate text-sm text-muted-foreground">{displayName}</div>}
        </div>
      </div>
      {bio ? <BioText text={bio} /> : <p className="text-sm italic text-muted-foreground">(empty bio)</p>}
      {links.length > 0 && (
        <ul className="space-y-1">
          {links.map((l) => (
            <li key={l} className="flex items-center gap-1.5 text-sm">
              <span aria-hidden>🔗</span>
              <a href={l} target="_blank" rel="noopener noreferrer" className={cn("truncate hover:underline", isRelay(l) ? "rounded bg-emerald-500/20 px-1 font-semibold text-emerald-700 dark:text-emerald-300" : "text-sky-700 dark:text-sky-300")}>{prettyLink(l)}</a>
            </li>
          ))}
        </ul>
      )}
      {!found && snapshot.outcome === "failed" && (
        <div className="rounded-lg bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
          Instagram&apos;s free API only shows the <b>first</b> link above. If this creator has more links, the Relay link may be one of them;
          add a HikerAPI key in Railway (<code>HIKER_API_KEY</code>) so every link is checked.
        </div>
      )}
      <div className={cn("rounded-lg px-3 py-2 text-sm font-medium", found ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : "bg-amber-500/15 text-amber-800 dark:text-amber-300")}>
        {found ? "✓ LaFetch Relay link is in this bio" : snapshot.outcome === "failed" ? "? Relay link not in the visible part; can't confirm" : "✗ No LaFetch Relay link in this bio"}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>As seen on Instagram {fmtAgo(snapshot.checked_at)}{snapshot.provider ? ` · via ${snapshot.provider}` : ""}</span>
        <a href={igUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Open on Instagram ↗</a>
      </div>
    </div>
  );
}

/** Loads the latest successful check for a creator, then shows the card. */
export function BioPreviewLoader({ id, username, displayName }: { id: string; username: string; displayName?: string | null }) {
  const [state, setState] = useState<{ loading: boolean; snapshot: BioSnapshot | null; error?: string }>({ loading: true, snapshot: null });
  useEffect(() => {
    let alive = true;
    fetch(`/api/la-fetch/creators/${id}?preview=1`)
      .then((r) => r.json())
      .then((j: { ok: boolean; error?: string; snapshot?: BioSnapshot | null }) => alive && setState({ loading: false, snapshot: j.snapshot ?? null, error: j.ok ? undefined : j.error }))
      .catch(() => alive && setState({ loading: false, snapshot: null, error: "Network error" }));
    return () => {
      alive = false;
    };
  }, [id]);
  if (state.loading) return <div className="text-sm text-muted-foreground">Loading preview…</div>;
  if (state.error) return <div className="text-sm text-red-600">{state.error}</div>;
  return <BioPreviewCard username={username} displayName={displayName} snapshot={state.snapshot} />;
}
