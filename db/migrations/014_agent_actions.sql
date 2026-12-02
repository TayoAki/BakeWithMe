-- Actions Shebly has proposed in chat that publish, send to a person or delete. Each waits for the person's yes.
create table agent_actions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  thread_id uuid not null references threads(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  tool text not null,
  request jsonb not null,
  summary text not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'declined', 'failed')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index agent_actions_thread on agent_actions(thread_id, created_at desc);
alter table agent_actions enable row level security;
create policy tenant on agent_actions to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update on agent_actions to realtoros_app;
