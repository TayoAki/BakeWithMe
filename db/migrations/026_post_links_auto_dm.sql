-- An Instagram post that was not made here can be tied to a product, so comments on it are answered about that product.
create table post_links (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  external_ref text not null,
  listing_id uuid not null references listings(id) on delete cascade,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  primary key (workspace_id, external_ref)
);
alter table post_links enable row level security;
create policy tenant on post_links to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on post_links to realtoros_app;

-- With automatic replies on: answer a product question left as a comment by private message, with the product's link.
alter table workspaces add column auto_reply_dm boolean not null default false;
