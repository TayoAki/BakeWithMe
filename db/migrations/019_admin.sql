-- Operator's view of the product: who signed up, what they use, what they cost, and the few controls a closed
-- beta needs (invite codes, disabling an account, suspending a workspace, password reset links).
-- These tables have no tenant: only the owner role reads and writes them, never the app role.
alter table users add column disabled_at timestamptz, add column last_seen_at timestamptz, add column invite_code text;
alter table workspaces add column suspended_at timestamptz, add column admin_note text;

create table invite_codes (
  code text primary key check (code ~ '^[A-Z0-9-]{4,40}$'),
  note text not null default '',
  max_uses int not null default 1 check (max_uses between 1 and 10000),
  uses int not null default 0,
  expires_at timestamptz,
  disabled boolean not null default false,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table password_resets (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table admin_events (
  id bigserial primary key,
  admin_id uuid references users(id) on delete set null,
  action text not null,
  subject text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
-- Earlier migrations granted the app role every table that existed then; make sure it has none of these.
revoke all on invite_codes, password_resets, app_settings, admin_events from realtoros_app;
