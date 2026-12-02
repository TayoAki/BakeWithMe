-- Each member can connect their own mailbox (Gmail or Outlook, through Composio) so follow-ups go out from them.
create table mailboxes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null check (provider in ('gmail', 'outlook')),
  address text not null default '',
  token_enc text not null,
  state text not null default 'active' check (state in ('active', 'needs_reconnect')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);
alter table mailboxes enable row level security;
create policy tenant on mailboxes to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on mailboxes to realtoros_app;
