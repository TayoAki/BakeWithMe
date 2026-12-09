-- Personal tokens that let an outside assistant (Claude, ChatGPT and others, over MCP) work in one workspace
-- as the person who made the token. Only a hash is kept; the token itself is shown once.
create table api_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  prefix text not null,
  allow_send boolean not null default false,
  calls int not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index api_tokens_ws on api_tokens (workspace_id) where revoked_at is null;
alter table api_tokens enable row level security;
create policy tenant on api_tokens to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update on api_tokens to realtoros_app;
