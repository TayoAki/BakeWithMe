-- RealtorOS MVP schema.
-- Every tenant table carries workspace_id and a row level security policy.
-- The API and job handlers connect as realtoros_app and set app.workspace_id per transaction.

create extension if not exists pgcrypto;

-- ---------- identity (not tenant data) ----------
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- ---------- tenant root ----------
create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  region text not null default 'US',
  timezone text not null,
  brand jsonb not null default '{}',
  kill_switch boolean not null default false,
  budget_alert_usd numeric(10,2) not null default 25,
  created_at timestamptz not null default now()
);
create table members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','agent')),
  digest_opt_in boolean not null default false,
  digest_hour int not null default 8 check (digest_hour between 0 and 23),
  quiet_start int not null default 21,
  quiet_end int not null default 7,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on members(user_id);

create table workflow_policies (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  workflow text not null,
  mode text not null default 'approve' check (mode in ('off','draft','approve')),
  paused boolean not null default false,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, workflow)
);

create table connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  provider text not null check (provider in ('instagram','sandbox')),
  account_id text not null,
  handle text not null,
  scopes text[] not null default '{}',
  can_read boolean not null default false,
  can_publish boolean not null default false,
  token_enc text,
  expires_at timestamptz,
  state text not null default 'active' check (state in ('active','needs_reconnect','revoked')),
  last_verified_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, provider, account_id)
);

-- ---------- chat and runs ----------
create table threads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null default 'New chat',
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  thread_id uuid not null references threads(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  card jsonb,
  created_at timestamptz not null default now()
);
create index on messages(thread_id, created_at);

create table listings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_key text not null,
  source_url text,
  title text not null,
  status text not null default 'draft' check (status in ('draft','verified','archived')),
  current_revision_id uuid,
  legacy_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, source_key)
);
create table listing_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid not null references listings(id) on delete cascade,
  version int not null,
  facts jsonb not null,
  provenance jsonb not null default '{}',
  rights_confirmed boolean not null default false,
  verified_at timestamptz,
  verified_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (listing_id, version)
);
create table assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid references listings(id) on delete cascade,
  kind text not null check (kind in ('photo','render')),
  object_key text not null,
  content_hash text not null,
  mime text not null,
  width int,
  height int,
  alt_text text,
  rights text not null default 'unconfirmed' check (rights in ('unconfirmed','agent_confirmed')),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, content_hash, listing_id)
);

create table workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  definition text not null,
  definition_version int not null default 1,
  trigger_key text not null,
  listing_id uuid references listings(id) on delete set null,
  thread_id uuid references threads(id) on delete set null,
  status text not null default 'running'
    check (status in ('needs_input','running','needs_review','scheduled','needs_attention','completed','cancelled')),
  stage text not null default 'created',
  next_action text,
  paused boolean not null default false,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, trigger_key)
);
create table step_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid not null references workflow_runs(id) on delete cascade,
  step text not null,
  status text not null default 'running' check (status in ('running','done','failed')),
  attempt int not null default 1,
  result jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (run_id, step)
);

-- Append-only stream. The id is the SSE cursor.
create table run_events (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid,
  thread_id uuid,
  kind text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on run_events(workspace_id, id);

create table audit_events (
  id bigserial primary key,
  workspace_id uuid references workspaces(id) on delete cascade,
  actor_type text not null check (actor_type in ('user','system','operator')),
  actor_id text,
  action text not null,
  subject text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on audit_events(workspace_id, id);

-- ---------- campaign, approval, delivery ----------
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid not null unique references workflow_runs(id) on delete cascade,
  listing_id uuid not null references listings(id) on delete cascade,
  listing_revision_id uuid not null references listing_revisions(id),
  brief jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table post_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  slot int not null check (slot between 1 and 3),
  version int not null,
  kind text not null check (kind in ('photo','carousel')),
  caption text not null,
  alt_text text not null,
  doc jsonb not null,
  asset_ids uuid[] not null default '{}',
  warnings text[] not null default '{}',
  is_current boolean not null default true,
  created_by text not null default 'shebly',
  created_at timestamptz not null default now(),
  unique (campaign_id, slot, version)
);
create unique index post_versions_one_current on post_versions(campaign_id, slot) where is_current;

create table approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  post_version_id uuid not null references post_versions(id),
  connection_id uuid not null references connections(id),
  payload_hash text not null,
  scheduled_at timestamptz not null,
  scheduled_zone text not null,
  policy_version int not null,
  status text not null default 'active' check (status in ('active','invalidated','revoked')),
  invalidated_reason text,
  approved_by uuid not null references users(id),
  approved_at timestamptz not null default now()
);
create table deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid not null references workflow_runs(id) on delete cascade,
  approval_id uuid references approvals(id),
  post_version_id uuid not null references post_versions(id),
  connection_id uuid references connections(id),
  effect_key text not null unique,
  payload_hash text not null,
  due_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled','publishing','unknown','confirmed','needs_attention','cancelled')),
  publisher_owner text not null default 'new' check (publisher_owner in ('new','legacy')),
  attempt int not null default 0,
  reconcile_attempts int not null default 0,
  provider_state jsonb not null default '{}',
  provider_media_id text,
  permalink text,
  hold_reason text,
  last_error text,
  claimed_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on deliveries(status, due_at);
-- One provider media id can back at most one delivery: a second insert is a duplicate post.
create unique index deliveries_media_once on deliveries(connection_id, provider_media_id) where provider_media_id is not null;

-- ---------- notifications, usage, privacy, migration ----------
create table notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null,
  subject_type text not null,
  subject_id uuid not null,
  period_key text not null default '',
  title text not null,
  body text not null default '',
  link text not null,
  state text not null default 'unread' check (state in ('unread','read','cleared')),
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, subject_id, period_key)
);
create table usage_entries (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid,
  stage text not null,
  kind text not null,
  units numeric not null,
  price_version text not null,
  cost_usd numeric(12,6) not null,
  created_at timestamptz not null default now()
);
create index on usage_entries(workspace_id, created_at);
create table privacy_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('export','delete')),
  status text not null default 'requested' check (status in ('requested','in_progress','completed')),
  requested_by uuid references users(id),
  operator text,
  notes text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create table migration_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  legacy_snapshot_id text not null,
  map_version int not null,
  state text not null default 'shadow' check (state in ('shadow','cutover','rolled_back')),
  id_map jsonb not null default '{}',
  diff jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, legacy_snapshot_id)
);
create table idempotency_keys (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  key text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, key)
);

-- Simulated Instagram account used when PROVIDER_MODE=sandbox. Not tenant data.
create table sandbox_media (
  id text primary key,
  account_id text not null,
  kind text not null,
  caption text,
  image_urls text[] not null default '{}',
  children text[] not null default '{}',
  status text not null default 'FINISHED',
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create table sandbox_faults (
  id bigserial primary key,
  account_id text not null,
  fault text not null,
  remaining int not null default 1
);

-- ---------- row level security ----------
do $$
declare t text;
begin
  foreach t in array array['members','workflow_policies','connections','threads','messages','listings',
    'listing_revisions','assets','workflow_runs','step_runs','run_events','audit_events','campaigns',
    'post_versions','approvals','deliveries','notifications','usage_entries','privacy_requests',
    'migration_batches','idempotency_keys']
  loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant on %I to realtoros_app
      using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
      with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
alter table workspaces enable row level security;
create policy tenant on workspaces to realtoros_app
  using (id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant usage on schema public to realtoros_app;
grant select, insert, update, delete on all tables in schema public to realtoros_app;
grant usage, select on all sequences in schema public to realtoros_app;
revoke all on sandbox_faults from realtoros_app;
-- run_events and audit_events are append-only for the app role.
revoke update, delete on run_events, audit_events from realtoros_app;

-- Pre-tenant lookups. These are the only cross-workspace reads the app role can make.
create function user_workspaces(p_user uuid) returns table (id uuid, name text, timezone text, role text)
language sql security definer set search_path = public as $$
  select w.id, w.name, w.timezone, m.role from members m join workspaces w on w.id = m.workspace_id where m.user_id = p_user
$$;
create function create_workspace(p_user uuid, p_name text, p_region text, p_timezone text, p_brand jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  insert into workspaces(name, region, timezone, brand) values (p_name, p_region, p_timezone, p_brand) returning id into ws;
  insert into members(workspace_id, user_id, role) values (ws, p_user, 'owner');
  insert into workflow_policies(workspace_id, workflow) values (ws, 'listing_launch');
  insert into audit_events(workspace_id, actor_type, actor_id, action) values (ws, 'user', p_user::text, 'workspace.created');
  return ws;
end $$;
create function is_member(p_user uuid, p_workspace uuid) returns text
language sql security definer set search_path = public as $$
  select role from members where user_id = p_user and workspace_id = p_workspace
$$;

create function notify_run_event() returns trigger language plpgsql as $$
begin
  perform pg_notify('ws_events', new.workspace_id::text);
  return new;
end $$;
create trigger run_events_notify after insert on run_events for each row execute function notify_run_event();
