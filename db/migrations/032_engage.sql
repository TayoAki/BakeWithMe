-- Where a brand should be taking part: the topics and accounts it follows, and a daily list of other people's
-- posts worth a comment. A person posts every comment themselves; nothing here is sent by the app.
alter table workspaces add column engage jsonb not null default '{}';

create table engage_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source text not null check (source in ('community', 'account', 'topic')),
  source_label text not null default '',
  handle text not null,
  shortcode text not null,
  url text not null,
  caption text not null default '',
  posted_at timestamptz,
  likes int,
  comments int,
  fit int not null default 0,
  reason text not null default '',
  draft text not null default '',
  alt text not null default '',
  status text not null default 'new' check (status in ('new', 'done', 'skipped')),
  said text,
  created_at timestamptz not null default now(),
  acted_at timestamptz,
  acted_by uuid references users(id) on delete set null,
  unique (workspace_id, shortcode)
);
create index engage_items_queue on engage_items (workspace_id, status, created_at desc);
alter table engage_items enable row level security;
create policy tenant on engage_items to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on engage_items to realtoros_app;
