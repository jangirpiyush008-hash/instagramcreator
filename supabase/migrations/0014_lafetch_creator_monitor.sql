-- LaFetch Creator Monitor (/la-fetch).
--
-- A separate product area inside DecodeCreator. Every table is prefixed
-- lafetch_ and nothing here alters existing DecodeCreator tables.
--
-- Access model (same convention as service_orders / admin_refunds):
--   * All writes go through server route handlers using the service role,
--     which enforce the member role (owner / editor / viewer).
--   * RLS is enabled on every table. Members get read-only SELECT policies
--     via lafetch_member_role(); there are no client write policies.
--   * lafetch_status_events and lafetch_audit_logs are append-only
--     (UPDATE / DELETE blocked by trigger, even for the service role).

-- ── Members & roles ──────────────────────────────────────────────────
create table if not exists lafetch_members (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  role       text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
create unique index if not exists lafetch_members_email_idx on lafetch_members (lower(email));

-- Invites for people who have not signed up yet; claimed on first visit.
create table if not exists lafetch_member_invites (
  email      text primary key check (email = lower(email)),
  role       text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create or replace function lafetch_member_role() returns text
language sql stable security definer set search_path = public as $$
  select role from lafetch_members where user_id = auth.uid()
$$;

-- ── Settings (single row) ────────────────────────────────────────────
create table if not exists lafetch_monitoring_settings (
  id                    smallint primary key default 1 check (id = 1),
  check_frequency_hours integer  not null default 24 check (check_frequency_hours between 1 and 720),
  batch_size            integer  not null default 25 check (batch_size between 1 and 500),
  concurrency           integer  not null default 3  check (concurrency between 1 and 10),
  removal_confirmations integer  not null default 2  check (removal_confirmations between 1 and 5),
  max_retries           integer  not null default 3  check (max_retries between 0 and 10),
  timezone              text     not null default 'Asia/Kolkata',
  default_recipients    text[]   not null default '{}',
  monitoring_enabled    boolean  not null default true,
  rules_seeded          boolean  not null default false,
  lock_until            timestamptz,
  lock_owner            text,
  last_tick_at          timestamptz,
  updated_at            timestamptz not null default now(),
  updated_by            uuid references auth.users(id) on delete set null
);
insert into lafetch_monitoring_settings (id) values (1) on conflict (id) do nothing;

-- Atomic lease so overlapping cron ticks never double-process.
create or replace function lafetch_try_lock(p_owner text, p_until timestamptz, p_now timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
declare got integer;
begin
  update lafetch_monitoring_settings
     set lock_owner = p_owner, lock_until = p_until
   where id = 1 and (lock_until is null or lock_until <= p_now or lock_owner = p_owner);
  get diagnostics got = row_count;
  return got = 1;
end $$;
revoke all on function lafetch_try_lock(text, timestamptz, timestamptz) from public, anon, authenticated;

-- ── Import batches ───────────────────────────────────────────────────
create table if not exists lafetch_import_batches (
  id          uuid primary key default gen_random_uuid(),
  total       integer not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null,
  notified_at timestamptz
);
create index if not exists lafetch_import_batches_pending_idx on lafetch_import_batches (created_at) where notified_at is null;

-- ── Monitored creators ───────────────────────────────────────────────
create table if not exists lafetch_monitored_creators (
  id                         uuid primary key default gen_random_uuid(),
  instagram_username         text not null check (instagram_username = lower(instagram_username) and instagram_username ~ '^[a-z0-9._]{1,30}$'),
  profile_url                text not null,
  display_name               text,
  notes                      text,
  status                     text not null default 'PENDING'
                               check (status in ('ACTIVE','REMOVED','NOT_ADDED','CHECK_FAILED','PROFILE_UNAVAILABLE','PENDING')),
  link_state                 text not null default 'never' check (link_state in ('never','active','removed')),
  lafetch_username           text,
  relay_url                  text,
  previous_lafetch_username  text,
  previous_relay_url         text,
  first_detected_at          timestamptz,
  last_confirmed_at          timestamptz,
  last_checked_at            timestamptz,
  last_success_at            timestamptz,
  removed_at                 timestamptz,
  restored_at                timestamptz,
  not_added_since            timestamptz not null default now(),
  pending_removal_count      integer not null default 0,
  consecutive_failures       integer not null default 0,
  last_error                 text,
  next_check_at              timestamptz default now(),
  import_batch_id            uuid references lafetch_import_batches(id) on delete set null,
  archived_at                timestamptz,
  created_by                 uuid references auth.users(id) on delete set null,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);
-- One record per Instagram account — prevents duplicate creators.
create unique index if not exists lafetch_creators_username_idx on lafetch_monitored_creators (instagram_username);
create index if not exists lafetch_creators_due_idx on lafetch_monitored_creators (next_check_at) where archived_at is null;
create index if not exists lafetch_creators_status_idx on lafetch_monitored_creators (status) where archived_at is null;
create index if not exists lafetch_creators_batch_idx on lafetch_monitored_creators (import_batch_id);
create index if not exists lafetch_creators_lafetch_user_idx on lafetch_monitored_creators (lower(lafetch_username));

-- ── Monitoring runs + per-check logs ─────────────────────────────────
create table if not exists lafetch_monitoring_runs (
  id          uuid primary key default gen_random_uuid(),
  trigger     text not null check (trigger in ('scheduled','manual')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  checked     integer not null default 0,
  succeeded   integer not null default 0,
  failed      integer not null default 0,
  status      text not null default 'running' check (status in ('running','completed','aborted')),
  note        text
);
create index if not exists lafetch_runs_started_idx on lafetch_monitoring_runs (started_at desc);

create table if not exists lafetch_monitoring_logs (
  id               bigserial primary key,
  creator_id       uuid not null references lafetch_monitored_creators(id) on delete cascade,
  run_id           uuid references lafetch_monitoring_runs(id) on delete set null,
  checked_at       timestamptz not null default now(),
  outcome          text not null check (outcome in ('found','not_found','failed','unavailable')),
  provider         text,
  lafetch_username text,
  relay_url        text,
  bio_excerpt      text,
  links            text[] not null default '{}',
  error            text,
  duration_ms      integer
);
create index if not exists lafetch_logs_creator_idx on lafetch_monitoring_logs (creator_id, checked_at desc);
create index if not exists lafetch_logs_checked_idx on lafetch_monitoring_logs (checked_at desc);

-- ── Status history (append-only) ────────────────────────────────────
create table if not exists lafetch_status_events (
  id                        uuid primary key default gen_random_uuid(),
  creator_id                uuid not null references lafetch_monitored_creators(id) on delete restrict,
  event_type                text not null check (event_type in (
    'CREATOR_ADDED','LINK_DETECTED','LINK_REMOVED','LINK_RESTORED','RELAY_CHANGED',
    'NOT_ADDED_CONFIRMED','CHECK_FAILED','PROFILE_UNAVAILABLE','CHECK_RECOVERED')),
  from_status               text,
  to_status                 text,
  lafetch_username          text,
  relay_url                 text,
  previous_lafetch_username text,
  previous_relay_url        text,
  last_confirmed_at         timestamptz,
  occurred_at               timestamptz not null default now(),
  details                   jsonb not null default '{}'::jsonb
);
create index if not exists lafetch_events_creator_idx on lafetch_status_events (creator_id, occurred_at desc);
create index if not exists lafetch_events_occurred_idx on lafetch_status_events (occurred_at desc);
create index if not exists lafetch_events_type_idx on lafetch_status_events (event_type, occurred_at desc);

create or replace function lafetch_block_mutation() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

drop trigger if exists lafetch_status_events_append_only on lafetch_status_events;
create trigger lafetch_status_events_append_only
  before update or delete on lafetch_status_events
  for each row execute function lafetch_block_mutation();

-- ── Automations ──────────────────────────────────────────────────────
create table if not exists lafetch_automation_rules (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  description      text,
  enabled          boolean not null default true,
  trigger_type     text not null check (trigger_type in (
    'link_removed','link_restored','link_detected','no_link','status_changed',
    'check_failed','initial_check_complete','schedule_daily','schedule_weekly')),
  conditions       jsonb not null default '[]'::jsonb,
  actions          jsonb not null default '[{"type":"send_email"}]'::jsonb,
  recipients       text[] not null default '{}',
  schedule         jsonb not null default '{}'::jsonb,
  options          jsonb not null default '{}'::jsonb,
  template_subject text not null,
  template_body    text not null,
  system_key       text unique,
  last_run_at      timestamptz,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists lafetch_automation_executions (
  id           uuid primary key default gen_random_uuid(),
  rule_id      uuid references lafetch_automation_rules(id) on delete set null,
  rule_name    text not null,
  -- Unique key per (rule, event / period / creator-bucket) = deduplication.
  dedup_key    text not null unique,
  trigger_type text not null,
  creator_id   uuid references lafetch_monitored_creators(id) on delete set null,
  event_id     uuid references lafetch_status_events(id) on delete set null,
  status       text not null check (status in ('pending','sent','skipped','failed','logged','test')),
  detail       text,
  created_at   timestamptz not null default now()
);
create index if not exists lafetch_exec_rule_idx on lafetch_automation_executions (rule_id, created_at desc);
create index if not exists lafetch_exec_created_idx on lafetch_automation_executions (created_at desc);

create table if not exists lafetch_notification_logs (
  id                  uuid primary key default gen_random_uuid(),
  execution_id        uuid references lafetch_automation_executions(id) on delete set null,
  rule_id             uuid references lafetch_automation_rules(id) on delete set null,
  creator_id          uuid references lafetch_monitored_creators(id) on delete set null,
  kind                text not null,
  recipients          text[] not null,
  subject             text not null,
  body_text           text not null,
  body_html           text not null,
  status              text not null check (status in ('queued','sent','failed')),
  provider_message_id text,
  attempts            integer not null default 0,
  last_error          text,
  next_retry_at       timestamptz,
  sent_at             timestamptz,
  created_at          timestamptz not null default now()
);
create index if not exists lafetch_notif_created_idx on lafetch_notification_logs (created_at desc);
create index if not exists lafetch_notif_retry_idx on lafetch_notification_logs (next_retry_at) where status = 'failed' and next_retry_at is not null;
create index if not exists lafetch_notif_creator_idx on lafetch_notification_logs (creator_id, created_at desc);

-- ── Audit log (append-only) ──────────────────────────────────────────
create table if not exists lafetch_audit_logs (
  id          bigserial primary key,
  actor_id    uuid references auth.users(id) on delete set null,
  actor_email text,
  action      text not null,
  target_type text,
  target_id   text,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists lafetch_audit_created_idx on lafetch_audit_logs (created_at desc);

drop trigger if exists lafetch_audit_logs_append_only on lafetch_audit_logs;
create trigger lafetch_audit_logs_append_only
  before update or delete on lafetch_audit_logs
  for each row execute function lafetch_block_mutation();

-- ── updated_at touch ─────────────────────────────────────────────────
create or replace function lafetch_touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists lafetch_rules_touch on lafetch_automation_rules;
create trigger lafetch_rules_touch before update on lafetch_automation_rules
  for each row execute function lafetch_touch_updated_at();

-- ── Row Level Security ───────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'lafetch_members','lafetch_member_invites','lafetch_monitoring_settings','lafetch_import_batches',
    'lafetch_monitored_creators','lafetch_monitoring_runs','lafetch_monitoring_logs','lafetch_status_events',
    'lafetch_automation_rules','lafetch_automation_executions','lafetch_notification_logs','lafetch_audit_logs'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_member_read', t);
    execute format(
      'create policy %I on %I for select to authenticated using (lafetch_member_role() is not null)',
      t || '_member_read', t);
  end loop;
end $$;

-- Invites and the audit log are visible to owners only.
drop policy if exists lafetch_member_invites_member_read on lafetch_member_invites;
drop policy if exists lafetch_member_invites_owner_read on lafetch_member_invites;
create policy lafetch_member_invites_owner_read on lafetch_member_invites
  for select to authenticated using (lafetch_member_role() = 'owner');
drop policy if exists lafetch_audit_logs_member_read on lafetch_audit_logs;
drop policy if exists lafetch_audit_logs_owner_read on lafetch_audit_logs;
create policy lafetch_audit_logs_owner_read on lafetch_audit_logs
  for select to authenticated using (lafetch_member_role() = 'owner');
