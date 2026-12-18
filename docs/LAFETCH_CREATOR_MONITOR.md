# LaFetch Creator Monitor — `/la-fetch`

A separate product area inside DecodeCreator that checks whether Instagram
creators keep their LaFetch Relay link (`relay.la-fetch.com/u/<name>` or
`relay.la-fetch.com/@<name>`) in their bio, records every change, and emails
reminders through configurable automations.

Nothing in the existing product was changed: new routes live under
`app/la-fetch/*` and `app/api/la-fetch/*`, logic under `core/lafetch/*`,
UI under `web/components/lafetch/*`, data in `lafetch_*` tables.

## Pages

| URL | What |
| --- | --- |
| `/la-fetch` | KPIs, active %, recent removals/restorations, activity, next run, recent emails, quick actions |
| `/la-fetch/creators` | All creators; add one creator, paste many URLs, or upload CSV/Excel (with preview + duplicate detection) |
| `/la-fetch/active`, `/removed`, `/not-added` | Filtered lists (+ CSV export) |
| `/la-fetch/creators/<id>` | Creator detail, timeline, removal/restoration/notification history, recent checks |
| `/la-fetch/history` | Every status event, monitoring runs, bio-check log |
| `/la-fetch/automations` | WHEN / IF / THEN automation builder, test, enable/disable, execution history |
| `/la-fetch/settings` | Reminder emails + test email, schedule, delivery log with retry, system status, team access |

## Setup (production)

1. **Run the migration** `supabase/migrations/0014_lafetch_creator_monitor.sql`
   in the Supabase SQL editor (safe to re-run).
2. **Set Railway env vars** (see `.env.example`):
   - `LAFETCH_OWNER_EMAILS` — your DecodeCreator login email(s).
   - `LAFETCH_CRON_SECRET` — long random string.
   - `LAFETCH_EMAIL_FROM` — a sender on a domain verified in Resend.
     `RESEND_API_KEY` is reused. Without a verified domain Resend only
     delivers to the Resend account's own address.
   - `HIKER_API_KEY` and/or `ENSEMBLEDATA_TOKEN` — already used by DecodeCreator.
3. **Add the scheduler.** In Railway: New → Cron job (or a second service
   with a cron schedule) running every 10 minutes (`*/10 * * * *`):
   ```bash
   curl -fsS -X POST https://decodecreator.com/api/la-fetch/cron -H "Authorization: Bearer $LAFETCH_CRON_SECRET"
   ```
   Any external scheduler works too (Supabase `pg_cron` + `pg_net`,
   cron-job.org, GitHub Actions). Settings → System status shows the heartbeat.
4. Sign in at `decodecreator.com`, open `/la-fetch`, set **Settings → Send
   reminders to**, press **Send test email**, then add creators.

## Free data source: Instagram Graph API (Business Discovery)

Checked first, at no cost. It reads the bio and website of any **Business or
Creator** Instagram account; personal accounts fall through to the paid
providers (if configured) or show *Check failed*. Limit is roughly 200
calls/hour for your account, so set **Settings → Creators per scheduler run**
to about 25–30 with the 10-minute cron.

One-time setup:
1. Use an Instagram account you control (for example LaFetch's). In the Instagram
   app go to Settings → Account type and switch it to **Professional (Business or
   Creator)**, then link it to a **Facebook Page** you manage.
2. Go to developers.facebook.com, choose **Create app**, and pick the Business type.
   You are its admin. In Development mode it works for your own account without
   App Review.
3. Open the **Graph API Explorer**, select the app, and generate a user token with
   `instagram_basic`, `pages_show_list`, `pages_read_engagement` (plus
   `business_management` if your Page is in Business Manager).
4. In the Explorer, run `me/accounts?fields=name,instagram_business_account`.
   The `instagram_business_account.id` (starts with 178414…) is `IG_GRAPH_USER_ID`.
5. Use a long-lived token. Either exchange the token for a 60-day one (Access Token
   Debugger, then "Extend"), or, better, create a **System User** token in Business
   Settings, which doesn't expire.
6. Set `IG_GRAPH_ACCESS_TOKEN` and `IG_GRAPH_USER_ID` in Railway, redeploy, and
   use **Settings → Test a username** to confirm.

## Google Sheet sync

Keep the creator list in a Google Sheet instead of importing by hand.

1. Run `supabase/migrations/0015_lafetch_sheet_sync.sql` in Supabase (adds four settings columns).
2. In the sheet: **Share → General access → Anyone with the link → Viewer**. No Google API key is needed; the sheet is read through its public CSV export.
3. Put Instagram links or @usernames in a column named **Instagram** (optional **Name** and **Notes** columns), or simply one link per row.
4. Paste the sheet link in **/la-fetch/settings → Google Sheet sync**, then click **Sync now**.

Each scheduler run reads the sheet at most every 10 minutes. Usernames that aren't monitored yet are added, checked right away and reported in one
"new creators checked" email; removal and restoration alerts then work as for any other creator. Deleting a row from the sheet never deletes the
creator or its history (archive it in the app instead). A sheet error is shown on the Settings page and never stops monitoring.

## Built-in scheduler

The Next.js server runs the monitoring tick itself every 5 minutes (`instrumentation.ts` → `web/lib/lafetch-scheduler.ts`), so no external cron
is required. The `/api/la-fetch/cron` endpoint still works as an extra trigger; the database lease prevents overlapping runs. Set
`LAFETCH_INTERNAL_SCHEDULER=off` to disable the built-in one. "Check now", imports and "Sync now" check the whole queue in the request
(about 45 seconds of work) instead of a single batch.

## How monitoring works

- Each cron tick checks creators whose `next_check_at` is due (batch size and
  parallelism configurable), then runs event automations, scheduled
  automations (daily / weekly / not-added reminders), "new creators checked"
  emails and email retries. A database lease prevents overlapping ticks.
- Default frequency 24 h. **Check now** works for one, selected, or all creators.
- Bio data comes from Instagram's official Graph API first, then licensed providers (HikerAPI → EnsembleData). The
  monitor does **not** use DecodeCreator's shared adapter chain because that
  falls back to mock data and caches profiles; here a provider error is
  always `CHECK FAILED`, never a removal.
- Both the bio text and link-in-bio (`external_url`, `bio_links`, including
  `l.instagram.com` redirects) are inspected. Only exact `relay.la-fetch.com`
  `/u/<name>` or `/@<name>` URLs count.
- Statuses: `ACTIVE`, `REMOVED`, `NOT_ADDED`, `CHECK_FAILED`,
  `PROFILE_UNAVAILABLE` (plus `PENDING` until the first check). A hidden
  `link_state` survives failures, so failures can't look like removals.
- A removal is confirmed after N consecutive *successful* checks without the
  link (default 2; the second check runs 1 h after the first miss).
- Failed checks retry after 15 min, 1 h, 4 h, then the normal schedule;
  a provider rate limit stops the batch and leaves the rest queued.

## History & data safety

- `lafetch_status_events` and `lafetch_audit_logs` are append-only (a trigger
  blocks UPDATE/DELETE). Creators are archived ("Stop monitoring"), never deleted.
- Every check is stored in `lafetch_monitoring_logs`.
- RLS is enabled on every table; members get read-only SELECT, all writes go
  through role-checked server routes (owner / editor / viewer).

## Automations & de-duplication

Seeded defaults (all editable): removal alert, not-added reminder (3 days, then
every 7, as one digest), restoration notice, daily summary 09:00, weekly report
Monday 09:00, and "new creators checked" (sent after each single or bulk add).

Every execution has a unique `dedup_key` (rule + event, rule + day/week, or
rule + creator + reminder bucket), so the same event never emails twice and
reminders don't repeat every cycle. Failed emails retry automatically
(5 min, 30 min, 2 h) or from the delivery log.

## Tests

```bash
npm run test:lafetch
```
Simulated fixtures cover the brief's scenarios: import, detection, username
extraction, ACTIVE, removal + alert, restoration, second removal, no
duplicate emails, API failures without false removals, retries/rate limits,
reminders, daily/weekly schedules and email retry.
