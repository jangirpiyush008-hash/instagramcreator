// LaFetch Creator Monitor — engine tests against simulated fixtures.
// Run: npm run test:lafetch
import { test } from "node:test";
import assert from "node:assert/strict";
import { FixtureBioProvider } from "../bio-provider";
import { addCreators, runScheduledAutomations, runTick, testRule, type EngineDeps } from "../engine";
import { MemoryMailer } from "../mailer";
import { buildImportPreview, parseCsv, parseInstagramRef, rowsFromTable, splitPasted } from "../import";
import { detectRelayLinks } from "../relay";
import { MemoryLafetchStore } from "../store";

function setup(start = "2026-12-17T03:00:00Z") {
  const store = new MemoryLafetchStore();
  const provider = new FixtureBioProvider();
  const mailer = new MemoryMailer();
  let now = new Date(start);
  const deps: EngineDeps = { store, provider, mailer, now: () => now };
  const advance = (hours: number) => {
    now = new Date(now.getTime() + hours * 3600_000);
  };
  return { store, provider, mailer, deps, advance, getNow: () => now };
}

const RELAY_BIO = "Fashion & travel ✈️ | shop my looks 👇";
const LINK = "https://relay.la-fetch.com/u/ujjwal";

async function seed(env: ReturnType<typeof setup>, opts: { removalConfirmations?: number } = {}) {
  await env.store.updateSettings({ default_recipients: ["alerts@example.com"], removal_confirmations: opts.removalConfirmations ?? 1 });
  // disable scheduled rules so they don't add noise to event tests
  await runTick(env.deps); // seeds rules
  for (const r of env.store.rules) if (r.trigger_type.startsWith("schedule") || r.trigger_type === "no_link" || r.trigger_type === "initial_check_complete") await env.store.updateRule(r.id, { enabled: false });
}

// ── Relay detection ─────────────────────────────────────────────────

test("detects every supported Relay URL shape", () => {
  const cases: [string, string, string][] = [
    ["https://relay.la-fetch.com/u/vinayaksoni", "vinayaksoni", "https://relay.la-fetch.com/u/vinayaksoni"],
    ["link: relay.la-fetch.com/u/lowkey_sukku.", "lowkey_sukku", "https://relay.la-fetch.com/u/lowkey_sukku"],
    ["https://relay.la-fetch.com/@jennie7", "jennie7", "https://relay.la-fetch.com/@jennie7"],
    ["http://RELAY.LA-FETCH.COM/@skyroot?utm=ig", "skyroot", "https://relay.la-fetch.com/@skyroot"],
    ["https://l.instagram.com/?u=https%3A%2F%2Frelay.la-fetch.com%2Fu%2Fwrapped&e=x", "wrapped", "https://relay.la-fetch.com/u/wrapped"],
  ];
  for (const [text, user, url] of cases) {
    const [hit] = detectRelayLinks([text]);
    assert.ok(hit, `no match for ${text}`);
    assert.equal(hit.lafetchUsername, user);
    assert.equal(hit.relayUrl, url);
  }
});

test("rejects look-alike and unverified links", () => {
  for (const t of [
    "https://relay.la-fetch.com.evil.io/u/x",
    "https://fakerelay.la-fetch.com/u/x",
    "https://la-fetch.com/u/x",
    "https://relay.la-fetch.com/",
    "https://relay.la-fetch.com/about",
    "https://linktr.ee/relay.la-fetch.com",
  ]) {
    assert.equal(detectRelayLinks([t]).length, 0, t);
  }
});

// ── Import ──────────────────────────────────────────────────────────

test("1. import normalizes URLs, handles and flags duplicates/invalid", () => {
  assert.deepEqual(parseInstagramRef("https://www.instagram.com/ujjwall_sharma1"), { username: "ujjwall_sharma1" });
  assert.deepEqual(parseInstagramRef("instagram.com/Ujjwall_Sharma1/?hl=en"), { username: "ujjwall_sharma1" });
  assert.deepEqual(parseInstagramRef("@someone"), { username: "someone" });
  assert.ok("error" in parseInstagramRef("https://www.instagram.com/reel/abc123/"));
  assert.ok("error" in parseInstagramRef("https://tiktok.com/@x"));

  const rows = splitPasted("https://www.instagram.com/ujjwall_sharma1\n@ujjwall_sharma1, newone  https://instagram.com/p/xyz bad!name").map((input) => ({ input }));
  const preview = buildImportPreview(rows, ["newone"]);
  assert.deepEqual(preview.map((p) => p.status), ["ready", "duplicate_in_file", "already_monitored", "invalid", "invalid"]);
  assert.equal(preview[0]!.profileUrl, "https://www.instagram.com/ujjwall_sharma1/");

  const csv = parseCsv('Name,Instagram URL,Notes\n"Sharma, U",https://www.instagram.com/ujjwall_sharma1,"vip ""A"""\nB,@b_creator,\n');
  const fromCsv = rowsFromTable(csv);
  assert.equal(fromCsv.length, 2);
  assert.equal(fromCsv[0]!.displayName, "Sharma, U");
  assert.equal(fromCsv[0]!.notes, 'vip "A"');
});

// ── Full lifecycle ──────────────────────────────────────────────────

test("2–13. detect → ACTIVE → removal alert → restore → second removal, no duplicates", async () => {
  const env = setup();
  await seed(env);
  env.provider.set("ujjwall_sharma1", { bio: RELAY_BIO, links: [LINK] });

  const added = await addCreators(env.deps, [{ instagram_username: "ujjwall_sharma1", profile_url: "https://www.instagram.com/ujjwall_sharma1/" }]);
  assert.equal(added.inserted.length, 1);
  // duplicate import is refused
  const again = await addCreators(env.deps, [{ instagram_username: "UJJWALL_SHARMA1", profile_url: "x" }]);
  assert.equal(again.inserted.length, 0);
  assert.equal(env.store.creators.size, 1);

  const id = added.inserted[0]!.id;
  await runTick(env.deps);
  let c = (await env.store.getCreator(id))!;
  // 2–4: identified, username extracted, ACTIVE
  assert.equal(c.status, "ACTIVE");
  assert.equal(c.lafetch_username, "ujjwal");
  assert.equal(c.relay_url, LINK);
  assert.ok(c.first_detected_at);
  const firstDetected = c.first_detected_at;
  assert.equal(env.mailer.sent.length, 0, "no email for a first detection by default");

  // daily verification keeps it ACTIVE and updates last_confirmed
  env.advance(24);
  await runTick(env.deps);
  c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "ACTIVE");
  const lastConfirmed = c.last_confirmed_at;
  assert.equal(env.store.events.filter((e) => e.event_type === "LINK_DETECTED").length, 1, "verification is not a new event");

  // 5–8: remove link in fixture → removal detected, email sent, date recorded
  env.provider.set("ujjwall_sharma1", { bio: RELAY_BIO, links: [] });
  env.advance(24);
  await runTick(env.deps);
  c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "REMOVED");
  assert.ok(c.removed_at);
  assert.equal(c.previous_lafetch_username, "ujjwal");
  assert.equal(c.previous_relay_url, LINK);
  assert.equal(c.first_detected_at, firstDetected);
  assert.equal(env.mailer.sent.length, 1);
  const alert = env.mailer.sent[0]!;
  assert.equal(alert.subject, "LaFetch Alert – @ujjwall_sharma1 Removed Relay Link");
  assert.match(alert.text, /Relay Username: ujjwal/);
  assert.match(alert.text, /Relay URL: https:\/\/relay\.la-fetch\.com\/u\/ujjwal/);
  assert.match(alert.text, /Status: REMOVED/);
  assert.deepEqual(alert.to, ["alerts@example.com"]);
  const removedEvent = env.store.events.find((e) => e.event_type === "LINK_REMOVED")!;
  assert.equal(removedEvent.last_confirmed_at, lastConfirmed);

  // further cycles while REMOVED: no new emails
  env.advance(24);
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 1, "no repeat removal email every cycle");

  // 9–10: restore
  env.provider.set("ujjwall_sharma1", { bio: RELAY_BIO, links: [LINK] });
  env.advance(24);
  await runTick(env.deps);
  c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "ACTIVE");
  assert.ok(c.restored_at);
  assert.equal(env.store.events.filter((e) => e.event_type === "LINK_RESTORED").length, 1);
  assert.equal(env.mailer.sent.length, 2);
  assert.match(env.mailer.sent[1]!.subject, /restored/);

  // 11–12: second removal → new event + second removal email
  env.provider.set("ujjwall_sharma1", { bio: "no link now", links: ["https://linktr.ee/ujjwal"] });
  env.advance(24);
  await runTick(env.deps);
  c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "REMOVED");
  assert.equal(env.store.events.filter((e) => e.event_type === "LINK_REMOVED").length, 2);
  assert.equal(env.mailer.sent.filter((m) => /Removed Relay Link/.test(m.subject)).length, 2);

  // 13: re-dispatching the same events never sends again
  const before = env.mailer.sent.length;
  const { dispatchEvent } = await import("../engine");
  for (const e of env.store.events) await dispatchEvent(env.deps, e, c);
  assert.equal(env.mailer.sent.length, before, "dedup keys block duplicate emails");

  // history is append-only and complete
  assert.deepEqual(
    env.store.events.map((e) => e.event_type),
    ["CREATOR_ADDED", "LINK_DETECTED", "LINK_REMOVED", "LINK_RESTORED", "LINK_REMOVED"],
  );
  assert.equal(env.store.logs.length, 6, "every check is logged");
});

test("14. API failures never cause false removals or removal emails", async () => {
  const env = setup();
  await seed(env);
  env.provider.set("creator_a", { bio: "x", links: ["https://relay.la-fetch.com/@a"] });
  const { inserted } = await addCreators(env.deps, [{ instagram_username: "creator_a", profile_url: "u" }]);
  const id = inserted[0]!.id;
  await runTick(env.deps);
  assert.equal((await env.store.getCreator(id))!.status, "ACTIVE");

  env.provider.set("creator_a", { fail: "HTTP 500" });
  for (let i = 0; i < 5; i++) {
    env.advance(24);
    await runTick(env.deps);
  }
  let c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "CHECK_FAILED");
  assert.equal(c.link_state, "active", "link state untouched by failures");
  assert.equal(env.store.events.filter((e) => e.event_type === "LINK_REMOVED").length, 0);
  assert.equal(env.mailer.sent.filter((m) => /Removed/.test(m.subject)).length, 0);
  assert.equal(env.store.events.filter((e) => e.event_type === "CHECK_FAILED").length, 1, "failure event only on transition");

  env.provider.set("creator_a", { unavailable: "Profile not found" });
  env.advance(24);
  await runTick(env.deps);
  c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "PROFILE_UNAVAILABLE");
  assert.equal(c.link_state, "active");

  // recovers straight back to ACTIVE with no removal
  env.provider.set("creator_a", { bio: "x", links: ["https://relay.la-fetch.com/@a"] });
  env.advance(24);
  await runTick(env.deps);
  c = (await env.store.getCreator(id))!;
  assert.equal(c.status, "ACTIVE");
  assert.equal(env.store.events.filter((e) => e.event_type === "LINK_REMOVED").length, 0);
});

test("failed checks are retried with backoff and rate limits stop the batch", async () => {
  const env = setup();
  await seed(env);
  await env.store.updateSettings({ concurrency: 1 });
  for (const u of ["r1", "r2", "r3"]) env.provider.set(u, { fail: "quota", rateLimited: true });
  await addCreators(env.deps, ["r1", "r2", "r3"].map((u) => ({ instagram_username: u, profile_url: u })));
  const res = await runTick(env.deps);
  assert.equal(res.check?.checked, 1, "stopped after rate limit");
  assert.equal(res.check?.rateLimited, true);
  const r1 = [...env.store.creators.values()].find((c) => c.instagram_username === "r1")!;
  const retryInMin = (new Date(r1.next_check_at!).getTime() - env.getNow().getTime()) / 60000;
  assert.equal(retryInMin, 15, "first retry after 15 minutes");
});

test("removal needs N consecutive successful misses when configured", async () => {
  const env = setup();
  await seed(env, { removalConfirmations: 2 });
  env.provider.set("b", { bio: "relay.la-fetch.com/u/bee", links: [] });
  const { inserted } = await addCreators(env.deps, [{ instagram_username: "b", profile_url: "b" }]);
  await runTick(env.deps);
  env.provider.set("b", { bio: "", links: [] });
  env.advance(24);
  await runTick(env.deps);
  assert.equal((await env.store.getCreator(inserted[0]!.id))!.status, "ACTIVE", "first miss is unconfirmed");
  env.advance(1);
  await runTick(env.deps);
  assert.equal((await env.store.getCreator(inserted[0]!.id))!.status, "REMOVED");
  assert.equal(env.mailer.sent.length, 1);
});

test("new creators (single or bulk) get one has-link / no-link email", async () => {
  const env = setup();
  await env.store.updateSettings({ default_recipients: ["me@example.com"] });
  await runTick(env.deps);
  for (const r of env.store.rules) if (r.trigger_type !== "initial_check_complete") await env.store.updateRule(r.id, { enabled: false });
  env.provider.set("has1", { bio: "", links: ["https://relay.la-fetch.com/u/has1"] });
  env.provider.set("none1", { bio: "hello", links: [] });
  env.provider.set("none2", { bio: "hi", links: [] });
  await addCreators(env.deps, ["has1", "none1", "none2"].map((u) => ({ instagram_username: u, profile_url: `https://www.instagram.com/${u}/` })));
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 1);
  const m = env.mailer.sent[0]!;
  assert.match(m.subject, /3 new creators checked/);
  assert.match(m.text, /Have the LaFetch Relay link \(1\)/);
  assert.match(m.text, /Do NOT have the Relay link \(2\)/);
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 1, "batch notified once");

  env.provider.set("solo", { bio: "", links: [] });
  await addCreators(env.deps, [{ instagram_username: "solo", profile_url: "https://www.instagram.com/solo/" }]);
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 2);
  assert.match(env.mailer.sent[1]!.text, /@solo/);
});

test("not-added reminder respects day threshold and repeat interval", async () => {
  // 03:00Z = 08:30 IST; reminder default 10:00 IST
  const env = setup("2026-12-17T03:00:00Z");
  await env.store.updateSettings({ default_recipients: ["me@example.com"] });
  await runTick(env.deps);
  for (const r of env.store.rules) if (r.system_key !== "creator_not_added") await env.store.updateRule(r.id, { enabled: false });
  env.provider.set("lazy", { bio: "", links: [] });
  await addCreators(env.deps, [{ instagram_username: "lazy", profile_url: "https://www.instagram.com/lazy/" }]);
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 0, "day 0: below 3-day threshold");

  // run cron every hour for 20 days
  let sends: number[] = [];
  for (let h = 1; h <= 20 * 24; h++) {
    env.advance(1);
    const before = env.mailer.sent.length;
    await runTick(env.deps);
    if (env.mailer.sent.length > before) sends.push(Math.floor(h / 24));
  }
  assert.deepEqual(sends, [3, 7, 14], "first reminder on day 3, then every 7 days — never every cycle");
  assert.match(env.mailer.sent[0]!.text, /@lazy/);
});

test("15. daily and weekly summaries fire once per period at the configured time", async () => {
  const env = setup("2026-12-14T00:00:00Z"); // Monday 05:30 IST
  await env.store.updateSettings({ default_recipients: ["me@example.com"] });
  await runTick(env.deps);
  for (const r of env.store.rules) if (!r.trigger_type.startsWith("schedule")) await env.store.updateRule(r.id, { enabled: false });
  env.provider.set("x1", { bio: "", links: ["https://relay.la-fetch.com/u/x1"] });
  env.provider.set("x2", { bio: "", links: [] });
  await addCreators(env.deps, [{ instagram_username: "x1", profile_url: "a" }, { instagram_username: "x2", profile_url: "b" }]);

  const subjects: string[] = [];
  for (let i = 0; i < 8 * 24 * 4; i++) {
    env.advance(0.25); // cron every 15 minutes for 8 days
    const before = env.mailer.sent.length;
    await runScheduledAutomations(env.deps);
    await runTick(env.deps);
    for (const m of env.mailer.sent.slice(before)) subjects.push(m.subject);
  }
  const daily = subjects.filter((s) => s.includes("Daily"));
  const weekly = subjects.filter((s) => s.includes("Weekly"));
  assert.equal(daily.length, 8, "one daily summary per day");
  assert.equal(weekly.length, 2, "Mondays 14 Dec and 21 Dec");
  const sample = env.mailer.sent.find((m) => m.subject.includes("Daily"))!;
  assert.match(sample.text, /Total monitored creators: 2/);
  assert.match(sample.text, /Active Relay links: 1 \(50%\)/);
  const wk = env.mailer.sent.find((m) => m.subject.includes("Weekly"))!;
  assert.match(wk.text, /Active Relay link percentage: 50%/);
});

test("email failures are logged and retried; test automation sends sample", async () => {
  const env = setup();
  await seed(env);
  env.provider.set("f", { bio: "", links: ["https://relay.la-fetch.com/u/f"] });
  await addCreators(env.deps, [{ instagram_username: "f", profile_url: "f" }]);
  await runTick(env.deps);
  env.provider.set("f", { bio: "", links: [] });
  env.mailer.failNext = 1;
  env.advance(24);
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 0);
  const failed = env.store.notifications.find((n) => n.status === "failed")!;
  assert.ok(failed.next_retry_at);
  assert.equal(failed.attempts, 1);
  env.advance(0.1);
  await runTick(env.deps);
  assert.equal(env.mailer.sent.length, 1, "retried after backoff");
  assert.equal(env.store.notifications.find((n) => n.id === failed.id)!.status, "sent");

  const rule = env.store.rules.find((r) => r.system_key === "creator_removed")!;
  await testRule(env.deps, rule);
  assert.match(env.mailer.sent.at(-1)!.subject, /^\[TEST\] LaFetch Alert – @f Removed Relay Link/);
});
