-- Designs made from templates that are downloaded rather than published: Facebook images, print pieces, branding,
-- presentations and guides. Each is an editable design; its pages are rendered when it is downloaded.
create table designs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  listing_id uuid references listings(id) on delete set null,
  template text not null,
  size text not null,
  title text not null check (char_length(title) between 1 and 200),
  design jsonb not null,
  page_count int not null default 1 check (page_count between 1 and 24),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index designs_recent on designs(workspace_id, updated_at desc);
alter table designs enable row level security;
create policy tenant on designs to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on designs to realtoros_app;
