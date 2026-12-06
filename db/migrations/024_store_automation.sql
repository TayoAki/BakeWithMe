-- Automation for a connected store. The owner states once that the store's product details are accurate and its
-- photos are theirs to use; from then on products picked or noticed in the store can be drafted without a separate
-- confirmation each time. What the store looked like last time is kept so changes can be noticed.
alter table store_connections add column attested_at timestamptz, add column attested_by uuid references users(id) on delete set null,
  add column settings jsonb not null default '{}', add column last_synced_at timestamptz;

create table store_products (
  connection_id uuid not null references store_connections(id) on delete cascade,
  external_id text not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null default '',
  price numeric,
  compare_at numeric,
  availability text,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (connection_id, external_id)
);
alter table store_products enable row level security;
create policy tenant on store_products to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on store_products to realtoros_app;
