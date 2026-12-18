// Instagram bio fetchers for LaFetch monitoring.
//
// Deliberately NOT the shared DataAdapter chain: that chain falls back to
// MockProvider (fabricated data) on errors and caches profiles for 24h.
// For monitoring either behaviour would be dangerous — a mocked bio
// without a Relay link would look exactly like a removal. Here every
// provider error is reported as a failure, never as "no link".
//
// Only authorized, paid data-provider APIs are used (HikerAPI,
// EnsembleData — the same licensed providers DecodeCreator already uses).
// No scraping, no Instagram login automation.

import { primaryRelayLink } from "./relay";

export type BioCheckResult =
  | {
      kind: "ok";
      provider: string;
      username: string;
      fullName?: string;
      bio: string;
      /** external_url + every bio_links url, already unwrapped */
      links: string[];
      isPrivate?: boolean;
      /**
       * false = the source only sees part of the links (Instagram's free
       * API returns just the first link), so "no Relay link" isn't proof.
       */
      linksComplete?: boolean;
    }
  | { kind: "unavailable"; provider: string; reason: string }
  | {
      kind: "failed";
      provider: string;
      error: string;
      rateLimited?: boolean;
      /** The profile was read, but not enough of it to decide (see linksComplete). */
      inconclusive?: boolean;
      partial?: { bio: string; links: string[]; fullName?: string };
    };

export interface BioProvider {
  readonly name: string;
  fetchBio(username: string): Promise<BioCheckResult>;
}

const TIMEOUT_MS = 15_000;

async function fetchJson(url: string, headers: Record<string, string>): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: controller.signal, cache: "no-store" });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(t);
  }
}

interface RawIgUser {
  username?: string;
  full_name?: string;
  biography?: string;
  external_url?: string | null;
  bio_links?: Array<{ url?: string; lynx_url?: string }>;
  is_private?: boolean;
}

function linksOf(u: RawIgUser): string[] {
  const out: string[] = [];
  if (u.external_url) out.push(u.external_url);
  for (const l of u.bio_links ?? []) {
    if (l.url) out.push(l.url);
    if (l.lynx_url) out.push(l.lynx_url);
  }
  return out;
}

function okFromUser(provider: string, requested: string, u: RawIgUser): BioCheckResult {
  const returned = (u.username ?? "").toLowerCase();
  if (!returned) return { kind: "failed", provider, error: "Provider returned no username" };
  if (returned !== requested.toLowerCase()) {
    // Providers sometimes fuzzy-match a different account. Never treat
    // someone else's bio as this creator's.
    return { kind: "failed", provider, error: `Provider returned a different account (@${returned})` };
  }
  return {
    kind: "ok",
    provider,
    username: returned,
    fullName: u.full_name || undefined,
    bio: u.biography ?? "",
    links: linksOf(u),
    isPrivate: u.is_private,
  };
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.name === "AbortError" ? "Timed out" : e.message.slice(0, 200);
  return String(e).slice(0, 200);
}

// Base URL override exists only so staging / end-to-end tests can point
// at a fixture server; production uses the real host.
function hikerBase(): string {
  return (process.env.LAFETCH_HIKER_BASE_URL ?? "https://api.hikerapi.com").replace(/\/$/, "");
}

/** HikerAPI — GET /v2/user/by/username (x-access-key). */
export class HikerBioProvider implements BioProvider {
  readonly name = "hiker";
  constructor(private readonly apiKey = (process.env.HIKER_API_KEY ?? "").trim()) {}

  async fetchBio(username: string): Promise<BioCheckResult> {
    try {
      const { status, json } = await fetchJson(
        `${hikerBase()}/v2/user/by/username?username=${encodeURIComponent(username)}`,
        { "x-access-key": this.apiKey },
      );
      if (status === 404) return { kind: "unavailable", provider: this.name, reason: "Profile not found" };
      if (status === 402 || status === 429) return { kind: "failed", provider: this.name, error: `Provider rate limit / quota (${status})`, rateLimited: true };
      if (status < 200 || status >= 300) return { kind: "failed", provider: this.name, error: `Provider returned HTTP ${status}` };
      const body = json as { user?: RawIgUser; detail?: string; status?: string } | null;
      if (!body?.user) {
        const detail = (body?.detail ?? "").toLowerCase();
        if (detail.includes("not found") || detail.includes("notfound")) {
          return { kind: "unavailable", provider: this.name, reason: "Profile not found" };
        }
        return { kind: "failed", provider: this.name, error: "Provider response had no user" };
      }
      return okFromUser(this.name, username, body.user);
    } catch (e) {
      return { kind: "failed", provider: this.name, error: errMsg(e) };
    }
  }
}

/** EnsembleData — GET /apis/instagram/user/detailed-info (token query). */
export class EnsembleDataBioProvider implements BioProvider {
  readonly name = "ensembledata";
  constructor(private readonly token = (process.env.ENSEMBLEDATA_TOKEN ?? "").trim().replace(/^["']|["']$/g, "")) {}

  async fetchBio(username: string): Promise<BioCheckResult> {
    try {
      const qs = new URLSearchParams({ username, token: this.token });
      const { status, json } = await fetchJson(`https://ensembledata.com/apis/instagram/user/detailed-info?${qs}`, {});
      if (status === 402 || status === 429 || status === 495) {
        return { kind: "failed", provider: this.name, error: `Provider rate limit / quota (${status})`, rateLimited: true };
      }
      if (status === 404) return { kind: "unavailable", provider: this.name, reason: "Profile not found" };
      if (status < 200 || status >= 300) {
        const detail = String((json as { detail?: unknown } | null)?.detail ?? "").toLowerCase();
        if (detail.includes("not found") || detail.includes("does not exist")) {
          return { kind: "unavailable", provider: this.name, reason: "Profile not found" };
        }
        return { kind: "failed", provider: this.name, error: `Provider returned HTTP ${status}` };
      }
      const user = (json as { data?: RawIgUser } | null)?.data;
      if (!user) return { kind: "failed", provider: this.name, error: "Provider response had no user" };
      return okFromUser(this.name, username, user);
    } catch (e) {
      return { kind: "failed", provider: this.name, error: errMsg(e) };
    }
  }
}

/**
 * Instagram Graph API — Business Discovery (official, free).
 *
 *   GET https://graph.facebook.com/{version}/{IG_GRAPH_USER_ID}
 *       ?fields=business_discovery.username(<name>){username,name,biography,website}
 *       &access_token=<IG_GRAPH_ACCESS_TOKEN>
 *
 * Needs an Instagram Business/Creator account (IG_GRAPH_USER_ID) linked to a
 * Facebook Page, and a Meta app token with instagram_basic +
 * pages_read_engagement (pages_show_list). It can only read OTHER
 * Business/Creator accounts; personal accounts come back as "not found",
 * which we report as a failure (never "no link") so the next provider in
 * the chain can try.
 */
export class InstagramGraphBioProvider implements BioProvider {
  readonly name = "instagram_graph";
  constructor(
    private readonly token = (process.env.IG_GRAPH_ACCESS_TOKEN ?? "").trim().replace(/^["']|["']$/g, ""),
    private readonly igUserId = (process.env.IG_GRAPH_USER_ID ?? "").trim(),
    private readonly version = (process.env.IG_GRAPH_API_VERSION ?? "v21.0").trim(),
  ) {}

  private base(): string {
    // Override exists only for staging / end-to-end tests.
    return (process.env.LAFETCH_GRAPH_BASE_URL ?? "https://graph.facebook.com").replace(/\/$/, "");
  }

  async fetchBio(username: string): Promise<BioCheckResult> {
    if (!this.token || !this.igUserId) return { kind: "failed", provider: this.name, error: "IG_GRAPH_ACCESS_TOKEN / IG_GRAPH_USER_ID not set" };
    // Business Discovery accepts only the plain username.
    const fields = `business_discovery.username(${username}){username,name,biography,website}`;
    const qs = new URLSearchParams({ fields, access_token: this.token });
    try {
      const { status, json } = await fetchJson(`${this.base()}/${this.version}/${encodeURIComponent(this.igUserId)}?${qs}`, {});
      const body = json as {
        business_discovery?: { username?: string; name?: string; biography?: string; website?: string | null };
        error?: { message?: string; code?: number; error_subcode?: number };
      } | null;
      if (body?.error || status < 200 || status >= 300) {
        const e = body?.error ?? {};
        const code = e.code ?? 0;
        // 4 / 17 / 32 / 613 / 80002 = Graph API rate limiting.
        if ([4, 17, 32, 613, 80002].includes(code) || status === 429) {
          return { kind: "failed", provider: this.name, error: "Instagram API rate limit reached", rateLimited: true };
        }
        if (code === 190) return { kind: "failed", provider: this.name, error: "Instagram API token is invalid or expired (IG_GRAPH_ACCESS_TOKEN)" };
        if (code === 110 || e.error_subcode === 2207013 || /cannot be found|not find user/i.test(e.message ?? "")) {
          return { kind: "failed", provider: this.name, error: "Not a Business/Creator account (or doesn't exist) — Instagram's free API can't read it" };
        }
        return { kind: "failed", provider: this.name, error: `Instagram API error${code ? ` ${code}` : ""}: ${(e.message ?? `HTTP ${status}`).slice(0, 160)}` };
      }
      const bd = body?.business_discovery;
      if (!bd) return { kind: "failed", provider: this.name, error: "Instagram API returned no profile" };
      const r = okFromUser(this.name, username, { username: bd.username, full_name: bd.name, biography: bd.biography, external_url: bd.website ?? null });
      // `website` is only the profile's FIRST link; further links are not
      // exposed by this API. With no website at all, nothing is hidden.
      return r.kind === "ok" ? { ...r, linksComplete: !bd.website } : r;
    } catch (e) {
      return { kind: "failed", provider: this.name, error: errMsg(e) };
    }
  }
}

/**
 * Fixture provider for tests and staging. Bios are supplied in memory;
 * a username mapped to an Error-like {fail} entry simulates an API error.
 */
export type FixtureEntry =
  | { bio: string; links?: string[]; fullName?: string }
  | { fail: string; rateLimited?: boolean }
  | { unavailable: string };

export class FixtureBioProvider implements BioProvider {
  readonly name = "fixture";
  constructor(public fixtures: Map<string, FixtureEntry> = new Map()) {}

  set(username: string, entry: FixtureEntry) {
    this.fixtures.set(username.toLowerCase(), entry);
  }

  async fetchBio(username: string): Promise<BioCheckResult> {
    const f = this.fixtures.get(username.toLowerCase());
    if (!f) return { kind: "unavailable", provider: this.name, reason: "No fixture for this username" };
    if ("fail" in f) return { kind: "failed", provider: this.name, error: f.fail, rateLimited: f.rateLimited };
    if ("unavailable" in f) return { kind: "unavailable", provider: this.name, reason: f.unavailable };
    return { kind: "ok", provider: this.name, username: username.toLowerCase(), bio: f.bio, links: f.links ?? [], fullName: f.fullName };
  }
}

/**
 * Tries providers in order. A provider failure moves on to the next one;
 * "unavailable" is only trusted when it is the first definitive answer.
 * If every provider fails, the result is a failure — never "no link".
 */
export class ChainBioProvider implements BioProvider {
  readonly name: string;
  constructor(private readonly providers: BioProvider[]) {
    this.name = providers.map((p) => p.name).join("+") || "none";
  }

  async fetchBio(username: string): Promise<BioCheckResult> {
    if (this.providers.length === 0) {
      return { kind: "failed", provider: "none", error: "No Instagram data source configured (set IG_GRAPH_ACCESS_TOKEN + IG_GRAPH_USER_ID, or HIKER_API_KEY / ENSEMBLEDATA_TOKEN)" };
    }
    const errors: string[] = [];
    let rateLimited = false;
    let partial: Extract<BioCheckResult, { kind: "ok" }> | null = null;
    for (const p of this.providers) {
      const r = await p.fetchBio(username);
      if (r.kind === "ok" && r.linksComplete === false && !primaryRelayLink([r.bio, ...r.links])) {
        // Saw only part of the links and no Relay link: ask a source that
        // sees every link before concluding anything.
        partial ??= r;
        continue;
      }
      if (r.kind !== "failed") return r;
      errors.push(`${p.name}: ${r.error}`);
      rateLimited = rateLimited || !!r.rateLimited;
    }
    if (partial) {
      const first = partial.links[0] ? ` (it shows ${partial.links[0].replace(/^https?:\/\/(www\.)?/, "")})` : "";
      return {
        kind: "failed",
        provider: partial.provider,
        inconclusive: true,
        rateLimited,
        partial: { bio: partial.bio, links: partial.links, fullName: partial.fullName },
        error: `Only the first bio link is visible to the free Instagram API${first}; the Relay link may be in another link. Add a HikerAPI key to check all links.${errors.length ? ` [${errors.join(" | ")}]` : ""}`.slice(0, 600),
      };
    }
    return { kind: "failed", provider: this.name, error: errors.join(" | "), rateLimited };
  }
}

/** Providers configured through env vars, in the order set by LAFETCH_PROVIDERS. */
export function defaultBioProvider(): BioProvider {
  const order = (process.env.LAFETCH_PROVIDERS ?? "instagram_graph,hiker,ensembledata")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const list: BioProvider[] = [];
  for (const name of order) {
    if (name === "instagram_graph" && (process.env.IG_GRAPH_ACCESS_TOKEN ?? "").trim() && (process.env.IG_GRAPH_USER_ID ?? "").trim()) list.push(new InstagramGraphBioProvider());
    if (name === "hiker" && (process.env.HIKER_API_KEY ?? "").trim()) list.push(new HikerBioProvider());
    if (name === "ensembledata" && (process.env.ENSEMBLEDATA_TOKEN ?? "").trim()) list.push(new EnsembleDataBioProvider());
  }
  return new ChainBioProvider(list);
}
