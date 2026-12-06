-- A workspace's online store, connected so its products can be picked instead of typed in.
-- Credentials are read-only keys or tokens for that store, kept encrypted like the Instagram token.
create table store_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  platform text not null check (platform in ('woocommerce', 'square', 'shopify')),
  -- The store's own id for the account: the site address for WooCommerce, the merchant id for Square.
  account_ref text not null,
  store_name text not null default '',
  store_url text,
  credentials_enc text not null,
  expires_at timestamptz,
  currency text,
  state text not null default 'active' check (state in ('active', 'needs_reconnect')),
  last_error text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, platform, account_ref)
);
alter table store_connections enable row level security;
create policy tenant on store_connections to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on store_connections to realtoros_app;
