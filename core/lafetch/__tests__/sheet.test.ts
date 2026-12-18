// Google Sheet sync: simulated sheet responses, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FixtureBioProvider } from "../bio-provider";
import { runTick, syncSheet, type EngineDeps } from "../engine";
import { MemoryMailer } from "../mailer";
import { fetchSheetRows, sheetCsvUrl } from "../sheet";
import { MemoryLafetchStore } from "../store";

const SHEET = "https://docs.google.com/spreadsheets/d/1C40uTSa4WJeb_e50jadGfJcXViY2lkXwJ7iqpRo3ZP0/edit?usp=sharing";

function fakeSheet() {
  const state = { csv: "", status: 200, type: "text/csv; charset=utf-8", calls: [] as string[] };
  const fetch = async (url: string) => {
    state.calls.push(url);
    return new Response(state.csv, { status: state.status, headers: { "content-type": state.type } });
  };
  return { state, fetch };
}

function setup() {
  const store = new MemoryLafetchStore();
  const provider = new FixtureBioProvider();
  const mailer = new MemoryMailer();
  const sheet = fakeSheet();
  let now = new Date("2026-12-18T05:00:00Z");
  const deps: EngineDeps = { store, provider, mailer, now: () => now, fetch: sheet.fetch };
  return { store, provider, mailer, sheet, deps, advance: (min: number) => (now = new Date(now.getTime() + min * 60_000)) };
}

test("converts every kind of Google Sheets link to a CSV export URL", () => {
  assert.deepEqual(sheetCsvUrl(SHEET), { url: "https://docs.google.com/spreadsheets/d/1C40uTSa4WJeb_e50jadGfJcXViY2lkXwJ7iqpRo3ZP0/export?format=csv" });
  assert.deepEqual(sheetCsvUrl("https://docs.google.com/spreadsheets/d/1C40uTSa4WJeb_e50jadGfJcXViY2lkXwJ7iqpRo3ZP0/edit#gid=123456"), {
    url: "https://docs.google.com/spreadsheets/d/1C40uTSa4WJeb_e50jadGfJcXViY2lkXwJ7iqpRo3ZP0/export?format=csv&gid=123456",
  });
  assert.deepEqual(sheetCsvUrl("https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pubhtml?gid=0"), {
    url: "https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pub?output=csv&gid=0",
  });
  assert.ok("error" in sheetCsvUrl("https://evil.example.com/spreadsheets/d/1C40uTSa4WJeb_e50jadGfJcXViY2lkXwJ7iqpRo3ZP0/edit"));
  assert.ok("error" in sheetCsvUrl("not a link"));
});

test("reads sheets with a header, with a loose header, and with no header", async () => {
  const { state, fetch } = fakeSheet();
  state.csv = "Name,Instagram,Notes\nVinayak,https://instagram.com/_.vinayaksoni._,top\nSukku,@lowkey.sukku,\n,,\n";
  assert.deepEqual((await fetchSheetRows(SHEET, fetch)).map((r) => [r.input, r.displayName, r.notes]), [
    ["https://instagram.com/_.vinayaksoni._", "Vinayak", "top"],
    ["@lowkey.sukku", "Sukku", undefined],
  ]);
  state.csv = "Creator name,Instagram Link\nA,https://www.instagram.com/xbhinav/\n";
  assert.deepEqual((await fetchSheetRows(SHEET, fetch)).map((r) => r.input), ["https://www.instagram.com/xbhinav/"]);
  state.csv = "Creators\nhttps://instagram.com/xbhinav\nhttps://instagram.com/lowkey.sukku\n";
  assert.deepEqual((await fetchSheetRows(SHEET, fetch)).map((r) => r.input), ["https://instagram.com/xbhinav", "https://instagram.com/lowkey.sukku"]);
});

test("a sheet that isn't shared gives a clear error", async () => {
  const { state, fetch } = fakeSheet();
  state.csv = "<html>Sign in</html>";
  state.type = "text/html; charset=utf-8";
  await assert.rejects(fetchSheetRows(SHEET, fetch), /Anyone with the link/);
});

test("sync adds only new usernames, emails once, and never deletes removed rows", async () => {
  const env = setup();
  await env.store.updateSettings({ default_recipients: ["me@example.com"], sheet_url: SHEET, sheet_sync_enabled: true });
  env.provider.set("xbhinav", { bio: "shop → relay.la-fetch.com/u/xbhinav" });
  env.provider.set("lowkey.sukku", { bio: "hi", links: ["https://www.wishlink.com/lowkey.sukku"] });
  env.sheet.state.csv = "Instagram\nhttps://instagram.com/xbhinav\n@lowkey.sukku\nnot a valid//handle\n";

  const t1 = await runTick(env.deps);
  assert.equal(t1.sheet?.added, 2);
  assert.equal(t1.sheet?.invalid, 1);
  const byName = new Map((await env.store.listCreators()).map((c) => [c.instagram_username, c]));
  assert.equal(byName.get("xbhinav")?.status, "ACTIVE");
  assert.equal(byName.get("lowkey.sukku")?.status, "NOT_ADDED");
  assert.match((await env.store.getSettings()).sheet_last_status ?? "", /^OK · 3 rows read · 2 new added/);
  const newMails = env.mailer.sent.filter((m) => /new creator/i.test(m.subject));
  assert.equal(newMails.length, 1, "one 'new creators checked' email for the batch");

  // Within 10 minutes the sheet is not read again.
  env.advance(5);
  await runTick(env.deps);
  assert.equal(env.sheet.state.calls.length, 1);

  // A row is deleted and a new one appears: only the new one is added.
  env.sheet.state.csv = "Instagram\n@lowkey.sukku\nhttps://instagram.com/_.vinayaksoni._\n";
  env.provider.set("_.vinayaksoni._", { bio: "relay.la-fetch.com/@vinayak" });
  env.advance(10);
  const t3 = await runTick(env.deps);
  assert.equal(t3.sheet?.added, 1);
  assert.equal(t3.sheet?.alreadyMonitored, 1);
  assert.equal((await env.store.listCreators()).length, 3, "xbhinav is kept even though its row was deleted");
});

test("a sheet error is recorded but never blocks monitoring", async () => {
  const env = setup();
  await env.store.updateSettings({ sheet_url: SHEET, sheet_sync_enabled: true });
  env.sheet.state.status = 500;
  const t = await runTick(env.deps);
  assert.equal(t.ok, true);
  assert.equal(t.sheet?.ok, false);
  assert.match((await env.store.getSettings()).sheet_last_status ?? "", /^Error · Google Sheets returned HTTP 500/);
  assert.equal((await syncSheet(env.deps)).skipped, "Synced recently");
});

test("sync is off unless enabled", async () => {
  const env = setup();
  await env.store.updateSettings({ sheet_url: SHEET, sheet_sync_enabled: false });
  assert.equal((await syncSheet(env.deps, { force: true })).skipped, "Sheet sync is off");
  assert.equal(env.sheet.state.calls.length, 0);
});

test("Check now drains the whole queue, not just one batch", async () => {
  const { runUntilDrained } = await import("../engine");
  const env = setup();
  const { addCreators } = await import("../engine");
  const names = Array.from({ length: 28 }, (_, i) => `creator_${i}`);
  for (const n of names) env.provider.set(n, { bio: i(n) });
  function i(n: string) { return n.endsWith("7") ? "relay.la-fetch.com/u/" + n : "no link"; }
  await addCreators(env.deps, names.map((n) => ({ instagram_username: n, profile_url: `https://www.instagram.com/${n}/` })));
  const r = await runUntilDrained(env.deps, { budgetMs: 30_000 });
  assert.equal(r.stoppedBy, "done");
  assert.equal(r.checked, 28);
  assert.equal((await env.store.listCreators()).filter((c) => c.status === "PENDING").length, 0);
});
