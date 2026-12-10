-- Matching an Instagram post to the product it shows. A confident match ties the post to the product by itself;
-- a less sure one is kept as a suggestion for the owner to accept. Each post is looked at once.
alter table post_links add column auto boolean not null default false, add column confidence numeric(3,2), add column reason text;
create table post_suggestions (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  external_ref text not null,
  listing_id uuid references listings(id) on delete cascade,
  confidence numeric(3,2) not null default 0,
  reason text not null default '',
  saw text not null default '',
  created_at timestamptz not null default now(),
  primary key (workspace_id, external_ref)
);
alter table post_suggestions enable row level security;
create policy tenant on post_suggestions to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on post_suggestions to realtoros_app;
