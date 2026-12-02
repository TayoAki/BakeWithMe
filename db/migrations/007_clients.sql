-- Client work: contacts and nurture, post-close care, buyer showings, transactions, seller packs, and a team with roles.

-- ---------- team ----------
alter table members add column title text not null default 'agent' check (title in ('broker_admin', 'team_lead', 'agent', 'coordinator', 'marketing'));
alter table members add column access text not null default 'all' check (access in ('all', 'assigned'));
alter table members add column permissions jsonb not null default '{}';
alter table members add column status text not null default 'active' check (status in ('active', 'suspended'));
update members set title = 'broker_admin' where role = 'owner';

-- A suspended member is no longer a member for any request.
create or replace function is_member(p_user uuid, p_workspace uuid) returns text
language sql security definer set search_path = public as $$
  select role from members where user_id = p_user and workspace_id = p_workspace and status = 'active'
$$;
create or replace function user_workspaces(p_user uuid) returns table (id uuid, name text, timezone text, role text)
language sql security definer set search_path = public as $$
  select w.id, w.name, w.timezone, m.role from members m join workspaces w on w.id = m.workspace_id where m.user_id = p_user and m.status = 'active'
$$;
create or replace function create_workspace(p_user uuid, p_name text, p_region text, p_timezone text, p_brand jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  insert into workspaces(name, region, timezone, brand) values (p_name, p_region, p_timezone, p_brand) returning id into ws;
  insert into members(workspace_id, user_id, role, title) values (ws, p_user, 'owner', 'broker_admin');
  insert into workflow_policies(workspace_id, workflow) values (ws, 'listing_launch');
  insert into audit_events(workspace_id, actor_type, actor_id, action) values (ws, 'user', p_user::text, 'workspace.created');
  return ws;
end $$;

create table invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  email text not null,
  title text not null check (title in ('team_lead', 'agent', 'coordinator', 'marketing')),
  access text not null default 'all' check (access in ('all', 'assigned')),
  token_hash text not null unique,
  invited_by uuid references users(id),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
-- Accepting happens before the person belongs to the workspace, so it goes through this function. The invite must be
-- unexpired, unused, and addressed to the email of the account accepting it.
create function accept_invite(p_token_hash text, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv invites%rowtype; mail text;
begin
  select * into inv from invites where token_hash = p_token_hash and accepted_at is null and expires_at > now() for update;
  if not found then return null; end if;
  select email into mail from users where id = p_user;
  if lower(mail) <> lower(inv.email) then return null; end if;
  insert into members(workspace_id, user_id, role, title, access) values (inv.workspace_id, p_user, 'agent', inv.title, inv.access)
    on conflict (workspace_id, user_id) do update set status = 'active', title = excluded.title, access = excluded.access;
  update invites set accepted_at = now() where id = inv.id;
  insert into audit_events(workspace_id, actor_type, actor_id, action, subject) values (inv.workspace_id, 'user', p_user::text, 'member.joined', inv.id::text);
  return inv.workspace_id;
end $$;
revoke all on function accept_invite(text, uuid) from public;
grant execute on function accept_invite(text, uuid) to realtoros_app;

-- ---------- contacts, sequences and touches ----------
create table sequences (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  key text not null,
  name text not null,
  audience text not null check (audience in ('buyer_lead', 'seller_lead', 'past_client')),
  steps jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, key)
);
create table contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  email text,
  phone text,
  stage text not null default 'buyer_lead' check (stage in ('buyer_lead', 'seller_lead', 'past_client', 'other')),
  address text not null default '',
  listing_id uuid references listings(id) on delete set null,
  lead_id uuid references leads(id) on delete set null,
  owner_user_id uuid references users(id) on delete set null,
  profile jsonb not null default '{}',
  notes text not null default '',
  closed_on date,
  sequence_id uuid references sequences(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table touches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  context text not null check (context in ('nurture', 'post_close')),
  label text not null,
  care_key text,
  sequence_id uuid references sequences(id) on delete set null,
  step int,
  channel text not null default 'email' check (channel in ('email', 'call', 'text')),
  due_at timestamptz not null,
  status text not null default 'planned' check (status in ('planned', 'draft', 'sending', 'sent', 'logged', 'skipped')),
  subject text,
  body text,
  note text,
  done_at timestamptz,
  done_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index touches_due on touches (workspace_id, status, due_at);

-- ---------- buyer showings ----------
create table showings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  listing_id uuid references listings(id) on delete set null,
  address text not null,
  place text not null default '',
  price numeric,
  beds numeric,
  baths numeric,
  start_at timestamptz not null,
  minutes int not null default 30 check (minutes between 10 and 240),
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'completed', 'cancelled')),
  host text not null default '',
  access text not null default '',
  notes text not null default '',
  feedback text not null default '',
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- ---------- transactions ----------
create table transactions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid references listings(id) on delete set null,
  contact_id uuid references contacts(id) on delete set null,
  title text not null,
  side text not null default 'buyer' check (side in ('buyer', 'seller')),
  client_name text not null default '',
  status text not null default 'under_contract' check (status in ('under_contract', 'closed', 'cancelled')),
  contract_on date not null default current_date,
  closing_at timestamptz,
  closing_location text not null default '',
  assignee_user_id uuid references users(id) on delete set null,
  people jsonb not null default '[]',
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create table transaction_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  transaction_id uuid not null references transactions(id) on delete cascade,
  title text not null,
  owner text not null default '',
  due_on date,
  status text not null default 'pending' check (status in ('pending', 'scheduled', 'waiting', 'to_schedule', 'done')),
  position int not null default 0,
  completed_at timestamptz,
  completed_by uuid references users(id)
);
create table documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  subject_type text not null check (subject_type in ('transaction', 'pack')),
  subject_id uuid not null,
  task_id uuid references transaction_tasks(id) on delete set null,
  name text not null,
  object_key text not null,
  mime text not null,
  size int not null,
  uploaded_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- ---------- seller packs ----------
create table seller_packs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid not null references listings(id) on delete cascade,
  contact_id uuid references contacts(id) on delete set null,
  prepared_for text not null default '',
  headline text not null default 'Your home. Your next chapter.',
  range_low numeric,
  range_high numeric,
  range_manual boolean not null default false,
  comps jsonb not null default '[]',
  plan jsonb not null default '[]',
  checklist jsonb not null default '[]',
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['invites', 'sequences', 'contacts', 'touches', 'showings', 'transactions', 'transaction_tasks', 'documents', 'seller_packs'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant on %I to realtoros_app
      using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
      with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to realtoros_app', t);
  end loop;
end $$;
