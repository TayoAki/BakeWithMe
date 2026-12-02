-- Post designs in Forme's document format, and the style presets used to generate them.
alter table post_versions add column design jsonb;
alter table workspaces add column content_preset text not null default 'editorial';

create table content_presets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  params jsonb not null,
  source text not null default 'custom' check (source in ('custom', 'reference')),
  reference_key text,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
alter table content_presets enable row level security;
create policy tenant on content_presets to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on content_presets to realtoros_app;
