-- Inbox (Instagram messages and comments), buyer pages, leads, recurring content, listing monitoring, reports.

alter table workspaces add column reply_mode text not null default 'draft' check (reply_mode in ('off', 'draft', 'auto_simple'));
alter table connections add column can_inbox boolean not null default false;
alter table listings add column monitor boolean not null default true;
alter table listings add column last_checked_at timestamptz;

create table inbox_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  connection_id uuid references connections(id) on delete set null,
  kind text not null check (kind in ('dm', 'comment')),
  external_id text not null,
  -- For a message: the sender's id, which a reply is addressed to. For a comment: the post it was left on.
  external_ref text,
  from_handle text not null default '',
  body text not null,
  context text,
  received_at timestamptz not null,
  intent text not null default 'other' check (intent in ('showing', 'price', 'details', 'availability', 'praise', 'spam', 'other')),
  priority int not null default 2,
  simple boolean not null default false,
  listing_id uuid references listings(id) on delete set null,
  status text not null default 'new' check (status in ('new', 'drafted', 'sending', 'replied', 'dismissed', 'failed')),
  draft_reply text,
  reply_text text,
  replied_at timestamptz,
  replied_by uuid references users(id),
  auto_replied boolean not null default false,
  last_error text,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, external_id)
);
create index inbox_items_open on inbox_items (workspace_id, status, received_at desc);

create table pages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,59}$'),
  kind text not null check (kind in ('bio', 'listing', 'quiz', 'guide')),
  listing_id uuid references listings(id) on delete cascade,
  title text not null,
  content jsonb not null default '{}',
  published boolean not null default false,
  views int not null default 0,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source text not null check (source in ('page', 'quiz', 'guide', 'dm', 'comment', 'manual')),
  page_id uuid references pages(id) on delete set null,
  listing_id uuid references listings(id) on delete set null,
  inbox_item_id uuid references inbox_items(id) on delete set null,
  name text not null default '',
  email text,
  phone text,
  handle text,
  message text not null default '',
  answers jsonb not null default '{}',
  consent boolean not null default false,
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'won', 'lost')),
  follow_up_at timestamptz,
  follow_up_draft text,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index leads_open on leads (workspace_id, status, created_at desc);

create table recurring_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid not null references listings(id) on delete cascade,
  cadence text not null check (cadence in ('weekly', 'biweekly', 'monthly')),
  weekday int not null check (weekday between 1 and 7),
  hour int not null check (hour between 0 and 23),
  active boolean not null default true,
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  last_run_id uuid,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, listing_id)
);

create table listing_changes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid not null references listings(id) on delete cascade,
  changes jsonb not null,
  fingerprint text not null,
  status text not null default 'new' check (status in ('new', 'applied', 'dismissed')),
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (listing_id, fingerprint)
);

create table reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  week_start date not null,
  data jsonb not null,
  summary text not null default '',
  created_at timestamptz not null default now(),
  unique (workspace_id, week_start)
);

create table plan_done (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  day date not null,
  key text not null,
  primary key (workspace_id, day, key)
);

-- A simulated Instagram inbox for the sandbox provider.
create table sandbox_inbox (
  id text primary key,
  account_id text not null,
  kind text not null,
  from_id text not null,
  from_handle text not null,
  body text not null,
  context text,
  created_at timestamptz not null default now(),
  reply text
);
revoke all on sandbox_inbox from realtoros_app;

do $$
declare t text;
begin
  foreach t in array array['inbox_items', 'pages', 'leads', 'recurring_plans', 'listing_changes', 'reports', 'plan_done'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant on %I to realtoros_app
      using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
      with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to realtoros_app', t);
  end loop;
end $$;

-- A public buyer page is found by its slug before any workspace is known. This returns only the workspace to scope to.
create function page_workspace(p_slug text) returns uuid
language sql security definer set search_path = public as $$
  select workspace_id from pages where slug = p_slug and published
$$;
revoke all on function page_workspace(text) from public;
grant execute on function page_workspace(text) to realtoros_app;
-- Slugs are unique across workspaces, so the check has to see all of them.
create function slug_taken(p_slug text) returns boolean
language sql security definer set search_path = public as $$
  select exists (select 1 from pages where slug = p_slug)
$$;
revoke all on function slug_taken(text) from public;
grant execute on function slug_taken(text) to realtoros_app;
