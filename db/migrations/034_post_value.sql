-- What each post is worth: orders from a connected store that came from Instagram (a tagged link in a reply,
-- the workspace's coupon, or Instagram as the source), kept without any customer details, and the share of
-- interested people the owner expects to buy, used for the estimate until real orders say otherwise.
create table store_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  connection_id uuid not null references store_connections(id) on delete cascade,
  external_id text not null,
  total numeric(12,2) not null,
  currency text,
  placed_at timestamptz not null,
  source text not null check (source in ('link', 'coupon', 'instagram')),
  post_ref text,
  product_keys text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (connection_id, external_id)
);
create index store_orders_ws on store_orders (workspace_id, placed_at desc);
alter table store_orders enable row level security;
create policy tenant on store_orders to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on store_orders to realtoros_app;
alter table store_connections add column orders_synced_at timestamptz;
alter table workspaces add column sale_rate numeric(5,2) not null default 5 check (sale_rate >= 0 and sale_rate <= 100);
