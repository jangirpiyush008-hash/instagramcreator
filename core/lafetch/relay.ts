// LaFetch Relay link detection.
//
// A creator "has their Relay link" when their Instagram bio text or their
// link-in-bio (external_url / bio_links) contains a URL on the exact host
// relay.la-fetch.com in one of the two supported profile shapes:
//
//   https://relay.la-fetch.com/u/<username>
//   https://relay.la-fetch.com/@<username>
//
// Anything else (other hosts, look-alike domains such as
// relay.la-fetch.com.evil.io, link shorteners, Linktree pages) is NOT
// counted — only verified Relay URLs are.

export interface RelayLink {
  /** LaFetch username exactly as written, without the leading @ */
  lafetchUsername: string;
  /** Canonical Relay URL, always https and lowercase host */
  relayUrl: string;
}

// Username charset mirrors what Relay issues: letters, digits, dot,
// underscore, hyphen. Capped at 64 to avoid pathological input.
const USERNAME = "[A-Za-z0-9._-]{1,64}";

// The host must be followed by "/" (so "relay.la-fetch.com.evil.io" can't
// match) and must not be preceded by a host character (so
// "fakerelay.la-fetch.com" or "x.relay.la-fetch.com" can't match).
const RELAY_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9.-])(?:https?:\/\/)?(?:www\.)?relay\.la-fetch\.com\/(u\/|@)(${USERNAME})(?=$|[\s/?#)\]}>"',;!|])`,
  "gi",
);

/**
 * Instagram wraps outbound links as l.instagram.com/?u=<encoded>. Unwrap
 * them so the real destination is inspected.
 */
export function unwrapInstagramRedirect(url: string): string {
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    if (/^l\.instagram\.com$/i.test(u.hostname)) {
      const inner = u.searchParams.get("u");
      if (inner) return inner;
    }
  } catch {
    // not a URL — fall through
  }
  return url;
}

function trimUsername(raw: string): string {
  // A trailing dot is almost always sentence punctuation ("my page:
  // relay.la-fetch.com/u/name."), never part of a Relay username.
  return raw.replace(/\.+$/, "");
}

/** Find every verified Relay link in the given texts (bio + links). */
export function detectRelayLinks(texts: Array<string | null | undefined>): RelayLink[] {
  const found = new Map<string, RelayLink>();
  for (const raw of texts) {
    if (!raw) continue;
    const text = unwrapInstagramRedirect(raw.trim());
    let decoded = text;
    try {
      decoded = decodeURIComponent(text);
    } catch {
      // keep as-is
    }
    for (const candidate of new Set([text, decoded])) {
      RELAY_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = RELAY_RE.exec(candidate)) !== null) {
        const shape = (m[1] ?? "").toLowerCase();
        const username = trimUsername(m[2] ?? "");
        if (!username) continue;
        const relayUrl =
          shape === "@"
            ? `https://relay.la-fetch.com/@${username}`
            : `https://relay.la-fetch.com/u/${username}`;
        const key = username.toLowerCase();
        if (!found.has(key)) found.set(key, { lafetchUsername: username, relayUrl });
      }
    }
  }
  return [...found.values()];
}

/** The primary link to record: the first one found. */
export function primaryRelayLink(texts: Array<string | null | undefined>): RelayLink | null {
  return detectRelayLinks(texts)[0] ?? null;
}
