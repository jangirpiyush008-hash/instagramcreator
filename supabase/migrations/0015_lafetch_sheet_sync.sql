-- LaFetch Creator Monitor: Google Sheet sync.
-- Adds the linked sheet and its last sync result to the single settings row.
-- Safe to re-run.
alter table lafetch_monitoring_settings add column if not exists sheet_url            text;
alter table lafetch_monitoring_settings add column if not exists sheet_sync_enabled   boolean not null default false;
alter table lafetch_monitoring_settings add column if not exists sheet_last_synced_at timestamptz;
alter table lafetch_monitoring_settings add column if not exists sheet_last_status    text;

alter table lafetch_monitoring_settings drop constraint if exists lafetch_settings_sheet_url_check;
alter table lafetch_monitoring_settings add constraint lafetch_settings_sheet_url_check
  check (sheet_url is null or sheet_url like 'https://docs.google.com/spreadsheets/%');
