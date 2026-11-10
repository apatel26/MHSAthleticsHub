-- MHS Athletics Hub schema (v1)
-- All tables are prefixed ath_ because the preview database is shared with JacketOps.
-- RLS is enabled on every table with NO policies and anon/authenticated are revoked:
-- only the server (service_role) can read or write.

create table if not exists ath_users (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  full_name text not null,
  password_hash text not null,
  role text not null default 'coach' check (role in ('admin', 'coach', 'display')),
  active boolean not null default true,
  must_change_password boolean not null default false,
  theme text not null default 'jacket-gold',
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ath_users_username_key on ath_users (lower(username));

create table if not exists ath_login_attempts (
  id bigint generated always as identity primary key,
  username text,
  ip text,
  success boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ath_login_attempts_user_idx on ath_login_attempts (lower(username), created_at desc);
create index if not exists ath_login_attempts_ip_idx on ath_login_attempts (ip, created_at desc);

create table if not exists ath_audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references ath_users (id) on delete set null,
  username text,
  action text not null,
  entity text,
  entity_id text,
  details jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists ath_audit_log_created_idx on ath_audit_log (created_at desc);

create table if not exists ath_workouts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  exercises jsonb not null default '[]'::jsonb,   -- [{name, sets, reps, notes}]
  timer_config jsonb,                              -- optional interval timer definition
  archived boolean not null default false,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ath_workouts_name_idx on ath_workouts (lower(name));

create table if not exists ath_schedule_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  start_time time,
  label text,                                      -- period / session name
  group_name text,                                 -- team or group
  title text not null,
  workout_id uuid references ath_workouts (id) on delete set null,
  notes text,
  created_by uuid references ath_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ath_schedule_entries_date_idx on ath_schedule_entries (entry_date, start_time);

create table if not exists ath_timer_rooms (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  state jsonb not null default '{"status":"idle"}'::jsonb,
  version bigint not null default 0,
  updated_by uuid references ath_users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create or replace function ath_touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists ath_users_touch on ath_users;
create trigger ath_users_touch before update on ath_users for each row execute function ath_touch_updated_at();
drop trigger if exists ath_workouts_touch on ath_workouts;
create trigger ath_workouts_touch before update on ath_workouts for each row execute function ath_touch_updated_at();
drop trigger if exists ath_schedule_entries_touch on ath_schedule_entries;
create trigger ath_schedule_entries_touch before update on ath_schedule_entries for each row execute function ath_touch_updated_at();
drop trigger if exists ath_timer_rooms_touch on ath_timer_rooms;
create trigger ath_timer_rooms_touch before update on ath_timer_rooms for each row execute function ath_touch_updated_at();

alter table ath_users enable row level security;
alter table ath_login_attempts enable row level security;
alter table ath_audit_log enable row level security;
alter table ath_workouts enable row level security;
alter table ath_schedule_entries enable row level security;
alter table ath_timer_rooms enable row level security;

revoke all on ath_users, ath_login_attempts, ath_audit_log, ath_workouts, ath_schedule_entries, ath_timer_rooms from anon, authenticated;
revoke all on function ath_touch_updated_at() from anon, authenticated, public;
