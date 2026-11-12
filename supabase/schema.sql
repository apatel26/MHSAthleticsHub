-- MHS Athletics Hub schema (v2: encrypted).
--
-- * Every table is prefixed ath_ because the preview database is shared with JacketOps.
-- * Anything sensitive is stored as AES-256-GCM ciphertext (*_enc) produced by the app. *_idx columns are
--   keyed hashes used only for lookups. Dates/times/ids/flags stay readable so they can be sorted and queried.
-- * RLS is enabled on every table with NO policies and anon/authenticated are revoked: only the server
--   (secret/service key) can read or write.
-- * Safe to run more than once. It upgrades the plaintext v1 tables ONLY if they are empty, and aborts
--   (changing nothing) if any v1 table holds data.

do $$
declare n bigint;
begin
  -- v1-only tables (replaced by ath_team_sessions / ath_tvs)
  if to_regclass('public.ath_workouts') is not null then
    execute 'select count(*) from public.ath_workouts' into n;
    if n > 0 then raise exception 'ath_workouts has % rows; refusing to drop v1 data', n; end if;
  end if;
  if to_regclass('public.ath_schedule_entries') is not null then
    execute 'select count(*) from public.ath_schedule_entries' into n;
    if n > 0 then raise exception 'ath_schedule_entries has % rows; refusing to drop v1 data', n; end if;
  end if;
  if to_regclass('public.ath_timer_rooms') is not null then
    execute 'select count(*) from public.ath_timer_rooms' into n;
    if n > 0 then raise exception 'ath_timer_rooms has % rows; refusing to drop v1 data', n; end if;
  end if;
  -- v1-shaped tables that reuse a name
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ath_users' and column_name = 'username') then
    execute 'select count(*) from public.ath_users' into n;
    if n > 0 then raise exception 'ath_users (v1) has % rows; refusing to drop', n; end if;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ath_audit_log' and column_name = 'username') then
    execute 'select count(*) from public.ath_audit_log' into n;
    if n > 0 then raise exception 'ath_audit_log (v1) has % rows; refusing to drop', n; end if;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ath_login_attempts' and column_name = 'username') then
    execute 'select count(*) from public.ath_login_attempts' into n;
    if n > 0 then raise exception 'ath_login_attempts (v1) has % rows; refusing to drop', n; end if;
  end if;

  drop table if exists public.ath_timer_rooms cascade;
  drop table if exists public.ath_schedule_entries cascade;
  drop table if exists public.ath_workouts cascade;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ath_audit_log' and column_name = 'username') then
    drop table public.ath_audit_log cascade;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ath_login_attempts' and column_name = 'username') then
    drop table public.ath_login_attempts cascade;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ath_users' and column_name = 'username') then
    drop table public.ath_users cascade;
  end if;
end $$;

create table if not exists ath_users (
  id uuid primary key default gen_random_uuid(),
  username_idx text not null unique,
  username_enc text not null,
  full_name_enc text not null,
  email_enc text not null,
  email_idx text not null unique,
  password_hash text not null,
  must_change_password boolean not null default true,
  active boolean not null default true,
  theme text not null default 'jacket-gold' check (char_length(theme) <= 40),
  digest_enabled boolean not null default true,
  session_version integer not null default 1,
  login_note_enc text,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ath_login_attempts (
  id bigint generated always as identity primary key,
  kind text not null,
  subject_hash text not null,
  success boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ath_login_attempts_lookup_idx on ath_login_attempts (kind, subject_hash, created_at desc);

create table if not exists ath_audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references ath_users (id) on delete set null,
  username_enc text,
  action text not null,
  entity text,
  entity_id text,
  details_enc text,
  created_at timestamptz not null default now()
);
create index if not exists ath_audit_log_created_idx on ath_audit_log (created_at desc);

-- One row per team's session on a day. plan_enc is the encrypted block list (what the TV shows).
create table if not exists ath_team_sessions (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  start_time time,
  team_enc text not null,
  title_enc text not null,
  notes_enc text,
  plan_enc text not null,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ath_team_sessions_date_idx on ath_team_sessions (entry_date, start_time);

-- A TV is a paired device (like a kiosk). Pairing PIN and device token are stored only as hashes.
create table if not exists ath_tvs (
  id uuid primary key default gen_random_uuid(),
  name_enc text not null,
  pair_pin_hash text,
  pair_pin_expires_at timestamptz,
  device_token_hash text,
  paired_at timestamptz,
  last_seen_at timestamptz,
  state_enc text,
  state_version bigint not null default 0,
  settings_enc text,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ath_tvs_pin_idx on ath_tvs (pair_pin_hash) where pair_pin_hash is not null;

-- Quotes / messages the TV rotates through when no workout is running.
create table if not exists ath_messages (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'quote' check (kind in ('quote', 'message')),
  text_enc text not null,
  author_enc text,
  active boolean not null default true,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Makes the daily email idempotent (one send per date even if the cron fires twice).
create table if not exists ath_digest_log (
  digest_date date primary key,
  sent_at timestamptz not null default now(),
  recipients integer not null default 0
);

-- Upgrades for databases created before these columns existed (no-ops on new ones).
alter table ath_users add column if not exists login_note_enc text;
alter table ath_tvs add column if not exists settings_enc text;
-- Round 4: each person's notification choices (encrypted JSON) and each workout's groups with their coaches (encrypted JSON).
alter table ath_users add column if not exists notify_prefs_enc text;
alter table ath_team_sessions add column if not exists groups_enc text;

create or replace function ath_touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists ath_users_touch on ath_users;
create trigger ath_users_touch before update on ath_users for each row execute function ath_touch_updated_at();
drop trigger if exists ath_team_sessions_touch on ath_team_sessions;
create trigger ath_team_sessions_touch before update on ath_team_sessions for each row execute function ath_touch_updated_at();
drop trigger if exists ath_tvs_touch on ath_tvs;
create trigger ath_tvs_touch before update on ath_tvs for each row execute function ath_touch_updated_at();
drop trigger if exists ath_messages_touch on ath_messages;
create trigger ath_messages_touch before update on ath_messages for each row execute function ath_touch_updated_at();

alter table ath_users enable row level security;
alter table ath_login_attempts enable row level security;
alter table ath_audit_log enable row level security;
alter table ath_team_sessions enable row level security;
alter table ath_tvs enable row level security;
alter table ath_messages enable row level security;
alter table ath_digest_log enable row level security;

revoke all on ath_users, ath_login_attempts, ath_audit_log, ath_team_sessions, ath_tvs, ath_messages, ath_digest_log from anon, authenticated;
revoke all on function ath_touch_updated_at() from anon, authenticated, public;

-- Round 6: workout presets (templates made from existing workouts) and the folders they live in.
-- Everything a person typed is encrypted, like the rest. Deleting a folder keeps its presets (they become "No folder").
create table if not exists ath_preset_folders (
  id uuid primary key default gen_random_uuid(),
  name_enc text not null,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ath_presets (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid references ath_preset_folders (id) on delete set null,
  name_enc text not null,
  start_time time,
  team_enc text not null,
  title_enc text not null,
  notes_enc text,
  plan_enc text not null,
  groups_enc text,
  sort_order integer not null default 0,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ath_presets_folder_idx on ath_presets (folder_id);
-- Round 6b: the order coaches drag presets into (inside a folder, or in the "No folder" list). Safe to run again.
alter table ath_presets add column if not exists sort_order integer not null default 0;

drop trigger if exists ath_preset_folders_touch on ath_preset_folders;
create trigger ath_preset_folders_touch before update on ath_preset_folders for each row execute function ath_touch_updated_at();
drop trigger if exists ath_presets_touch on ath_presets;
create trigger ath_presets_touch before update on ath_presets for each row execute function ath_touch_updated_at();

alter table ath_preset_folders enable row level security;
alter table ath_presets enable row level security;
revoke all on ath_preset_folders, ath_presets from anon, authenticated;

-- Round 8: coach presets for "Coaches on Site" (a named set of groups and the coaches in charge of each, reusable on any workout).
-- The name and the groups are encrypted like everything else a person types. Safe to run again.
create table if not exists ath_group_presets (
  id uuid primary key default gen_random_uuid(),
  name_enc text not null,
  groups_enc text not null,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists ath_group_presets_touch on ath_group_presets;
create trigger ath_group_presets_touch before update on ath_group_presets for each row execute function ath_touch_updated_at();

alter table ath_group_presets enable row level security;
revoke all on ath_group_presets from anon, authenticated;
