-- The conversation view. A person's direct messages read as one thread: what they wrote, what was answered, and
-- anything sent to them after the answer. A message someone has opened is no longer unread, and a lead can carry
-- its own title so it reads as a deal.
alter table inbox_items add column seen_at timestamptz;
alter table leads add column title text;

create table thread_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  connection_id uuid not null references connections(id) on delete cascade,
  handle text not null,
  body text not null,
  sent_by uuid references users(id) on delete set null,
  status text not null default 'sent' check (status in ('sent', 'failed')),
  error text,
  created_at timestamptz not null default now()
);
create index thread_messages_handle on thread_messages (workspace_id, lower(handle), created_at);
alter table thread_messages enable row level security;
create policy tenant on thread_messages to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on thread_messages to realtoros_app;
