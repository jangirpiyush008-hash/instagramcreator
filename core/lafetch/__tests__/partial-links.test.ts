// The free Instagram API returns only a profile's FIRST link. A Relay link
// in the 2nd/3rd link must never be reported as "not added" or "removed".
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChainBioProvider, FixtureBioProvider, type BioCheckResult, type BioProvider } from "../bio-provider";
import { applyCheckResult } from "../state-machine";
import type { MonitoredCreator } from "../types";
import { DEFAULT_SETTINGS } from "../types";

class FirstLinkOnly implements BioProvider {
  readonly name = "instagram_graph";
  constructor(private first: string | null, private bio = "Athlete") {}
  async fetchBio(u: string): Promise<BioCheckResult> {
    return { kind: "ok", provider: this.name, username: u, bio: this.bio, links: this.first ? [this.first] : [], linksComplete: !this.first };
  }
}

const creator = (over: Partial<MonitoredCreator> = {}): MonitoredCreator => ({
  id: "c1", instagram_username: "premunseenn", profile_url: "https://www.instagram.com/premunseenn/", display_name: null, notes: null,
  status: "PENDING", link_state: "never", lafetch_username: null, relay_url: null, previous_lafetch_username: null, previous_relay_url: null,
  first_detected_at: null, last_confirmed_at: null, last_checked_at: null, last_success_at: null, removed_at: null, restored_at: null,
  not_added_since: "2026-12-18T00:00:00Z", pending_removal_count: 0, consecutive_failures: 0, last_error: null, next_check_at: null,
  import_batch_id: null, archived_at: null, created_at: "2026-12-18T00:00:00Z", updated_at: "2026-12-18T00:00:00Z", ...over,
});
const now = new Date("2026-12-18T10:00:00Z");

test("free API sees only wishlink → falls through to a full source that finds the Relay link", async () => {
  const full = new FixtureBioProvider();
  full.set("premunseenn", { bio: "Athlete", links: ["https://wishlink.com/whoissprem", "https://youtube.com/@premunseenn", "https://relay.la-fetch.com/@premunseenn"] });
  const r = await new ChainBioProvider([new FirstLinkOnly("https://wishlink.com/whoissprem"), full]).fetchBio("premunseenn");
  assert.equal(r.kind, "ok");
  const t = applyCheckResult(creator(), r, now, DEFAULT_SETTINGS);
  assert.equal(t.patch.status, "ACTIVE");
  assert.equal(t.lafetchUsername, "premunseenn");
});

test("free API only, Relay not in first link → inconclusive, not NOT_ADDED", async () => {
  const r = await new ChainBioProvider([new FirstLinkOnly("https://wishlink.com/whoissprem")]).fetchBio("premunseenn");
  assert.equal(r.kind, "failed");
  assert.ok(r.kind === "failed" && r.inconclusive && /first bio link/.test(r.error));
  const t = applyCheckResult(creator(), r, now, DEFAULT_SETTINGS);
  assert.equal(t.patch.status, "CHECK_FAILED");
  assert.equal(t.patch.next_check_at, new Date(now.getTime() + 24 * 3600_000).toISOString(), "no fast retries for an inconclusive read");
});

test("an ACTIVE creator is never marked removed from a first-link-only read", async () => {
  const r = await new ChainBioProvider([new FirstLinkOnly("https://wishlink.com/whoissprem")]).fetchBio("premunseenn");
  let c = creator({ status: "ACTIVE", link_state: "active", lafetch_username: "premunseenn", relay_url: "https://relay.la-fetch.com/@premunseenn" });
  for (let i = 0; i < 3; i++) {
    const t = applyCheckResult(c, r, now, { ...DEFAULT_SETTINGS, removal_confirmations: 1 });
    assert.notEqual(t.patch.status, "REMOVED");
    assert.ok(!t.events.some((e) => e.event_type === "LINK_REMOVED"));
    assert.equal(t.patch.link_state, undefined, "link_state untouched");
    c = { ...c, ...t.patch } as MonitoredCreator;
  }
});

test("free API with no links at all is conclusive: NOT_ADDED", async () => {
  const r = await new ChainBioProvider([new FirstLinkOnly(null, "just vibes")]).fetchBio("someone");
  assert.equal(r.kind, "ok");
  assert.equal(applyCheckResult(creator(), r, now, DEFAULT_SETTINGS).patch.status, "NOT_ADDED");
});

test("free API whose first link IS the Relay link: ACTIVE without extra calls", async () => {
  let calls = 0;
  const spy: BioProvider = { name: "hiker", fetchBio: async () => { calls++; return { kind: "failed", provider: "hiker", error: "x" }; } };
  const r = await new ChainBioProvider([new FirstLinkOnly("https://relay.la-fetch.com/@premunseenn"), spy]).fetchBio("premunseenn");
  assert.equal(r.kind, "ok");
  assert.equal(calls, 0);
});
