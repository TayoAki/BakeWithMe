-- Auto-send templates, the reason behind each suggested reply, and named content series.

alter table workspaces add column auto_send boolean not null default false;
alter table workspaces add column auto_matching text not null default 'exact' check (auto_matching in ('exact', 'contains'));
alter table workspaces add column auto_frequency text not null default 'once' check (auto_frequency in ('once', 'always'));
alter table workspaces add column draft_others boolean not null default true;
-- Sending simple answers without a template is replaced by templates the agent picks.
update workspaces set reply_mode = 'draft' where reply_mode = 'auto_simple';

create table auto_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('guide', 'hours', 'thanks')),
  name text not null,
  keywords text not null,
  reply text not null,
  page_id uuid references pages(id) on delete set null,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind)
);
alter table auto_templates enable row level security;
create policy tenant on auto_templates to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on auto_templates to realtoros_app;

alter table inbox_items add column template_id uuid references auto_templates(id) on delete set null;
alter table inbox_items add column reason text;

alter table recurring_plans add column name text not null default '';
alter table recurring_plans add column lead_days int not null default 2 check (lead_days between 0 and 7);
