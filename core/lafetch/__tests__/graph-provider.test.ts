// Instagram Graph API (Business Discovery) provider — simulated responses.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ChainBioProvider, FixtureBioProvider, InstagramGraphBioProvider } from "../bio-provider";
import { applyCheckResult } from "../state-machine";
import type { MonitoredCreator } from "../types";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockFetch(status: number, body: unknown, seen?: string[]) {
  globalThis.fetch = (async (url: string | URL) => {
    seen?.push(String(url));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const provider = () => new InstagramGraphBioProvider("tok", "17841400000000000", "v21.0");

test("reads bio + website and builds the Business Discovery request", async () => {
  const seen: string[] = [];
  mockFetch(200, { business_discovery: { username: "_.vinayaksoni._", name: "Vinayak", biography: "creator", website: "https://relay.la-fetch.com/u/vinayaksoni" }, id: "1" }, seen);
  const r = await provider().fetchBio("_.vinayaksoni._");
  assert.equal(r.kind, "ok");
  if (r.kind !== "ok") return;
  assert.deepEqual(r.links, ["https://relay.la-fetch.com/u/vinayaksoni"]);
  assert.equal(r.fullName, "Vinayak");
  const u = new URL(seen[0]!);
  assert.equal(u.origin + u.pathname, "https://graph.facebook.com/v21.0/17841400000000000");
  assert.equal(u.searchParams.get("fields"), "business_discovery.username(_.vinayaksoni._){username,name,biography,website}");
  assert.equal(u.searchParams.get("access_token"), "tok");
});

test("personal / missing account is a failure, never 'no link'", async () => {
  mockFetch(400, { error: { message: "Invalid user id", type: "OAuthException", code: 110, error_subcode: 2207013 } });
  const r = await provider().fetchBio("someone_personal");
  assert.equal(r.kind, "failed");
  if (r.kind === "failed") assert.match(r.error, /Business\/Creator/);
});

test("rate limits and bad tokens are classified", async () => {
  mockFetch(400, { error: { message: "Application request limit reached", code: 4 } });
  const a = await provider().fetchBio("x");
  assert.ok(a.kind === "failed" && a.rateLimited);
  mockFetch(400, { error: { message: "Error validating access token", code: 190 } });
  const b = await provider().fetchBio("x");
  assert.ok(b.kind === "failed" && /token/.test(b.error) && !b.rateLimited);
});

test("different account returned is refused", async () => {
  mockFetch(200, { business_discovery: { username: "someoneelse", biography: "relay.la-fetch.com/u/x" } });
  const r = await provider().fetchBio("me");
  assert.equal(r.kind, "failed");
});

test("missing config fails clearly", async () => {
  const r = await new InstagramGraphBioProvider("", "").fetchBio("x");
  assert.ok(r.kind === "failed" && /IG_GRAPH_ACCESS_TOKEN/.test(r.error));
});

test("chain falls back to the paid provider for personal accounts", async () => {
  mockFetch(400, { error: { message: "cannot be found", code: 110 } });
  const paid = new FixtureBioProvider();
  paid.set("personal_acc", { bio: "hi", links: ["https://relay.la-fetch.com/@personal"] });
  const r = await new ChainBioProvider([provider(), paid]).fetchBio("personal_acc");
  assert.equal(r.kind, "ok");
  assert.equal(r.provider, "fixture");
});

test("a Graph API failure on an ACTIVE creator never becomes a removal", async () => {
  mockFetch(400, { error: { message: "cannot be found", code: 110 } });
  const r = await provider().fetchBio("c");
  const c = { status: "ACTIVE", link_state: "active", consecutive_failures: 0, pending_removal_count: 0, lafetch_username: "c", relay_url: "https://relay.la-fetch.com/u/c", last_confirmed_at: null } as unknown as MonitoredCreator;
  const t = applyCheckResult(c, r, new Date(), { removal_confirmations: 1, max_retries: 3, check_frequency_hours: 24 });
  assert.equal(t.patch.status, "CHECK_FAILED");
  assert.equal(t.patch.link_state, undefined);
  assert.ok(!t.events.some((e) => e.event_type === "LINK_REMOVED"));
});
