"use client";

import Link from "next/link";
import { useState } from "react";
import { btn } from "./ui";

export interface RelayFirstRow {
  id: string;
  instagram_username: string;
  display_name: string | null;
}

/** Creators whose first bio link isn't the Relay link, with a ready-to-send message. */
export function RelayFirstList({ rows }: { rows: RelayFirstRow[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  const message = (r: RelayFirstRow) =>
    `Hi ${r.display_name || "@" + r.instagram_username}! Quick request from the LaFetch team: could you move your LaFetch Relay link ` +
    `(relay.la-fetch.com/@…) to the FIRST position in your Instagram bio links? Edit profile → Links → drag it to the top. ` +
    `This lets us verify it automatically and keep your account in good standing. Thank you!`;
  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((k) => (k === key ? null : k)), 2000);
    } catch {
      setCopied(null);
    }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Instagram&apos;s free API only shows a creator&apos;s <b>first</b> link. These creators have another link first, so the Relay link can&apos;t be
        verified. Ask them to move the Relay link to the top; the next check will then show them as Active.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn.outline} onClick={() => copy(rows.map((r) => "@" + r.instagram_username).join("\n"), "all")}>{copied === "all" ? "Copied ✓" : `Copy all ${rows.length} usernames`}</button>
      </div>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <Link href={`/la-fetch/creators/${r.id}`} className="font-medium hover:underline">@{r.instagram_username}</Link>
              {r.display_name && <span className="ml-2 text-xs text-muted-foreground">{r.display_name}</span>}
            </div>
            <div className="flex gap-1">
              <a className={btn.ghost} href={`https://ig.me/m/${r.instagram_username}`} target="_blank" rel="noopener noreferrer">Message on Instagram ↗</a>
              <button type="button" className={btn.ghost} onClick={() => copy(message(r), r.id)}>{copied === r.id ? "Copied ✓" : "Copy message"}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
