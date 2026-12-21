-- A post's picture, kept so a comment can be read beside what it is about: a still is saved here (Instagram's own
-- media links expire, and a reel has no still at all), with where the post lives and when it went up. And the
-- profile picture and name Instagram gives for someone who has messaged the account.
create table post_media (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  external_ref text not null,
  media_url text,
  video boolean not null default false,
  permalink text,
  published_at timestamptz,
  thumb_key text,
  fetched_at timestamptz not null default now(),
  primary key (workspace_id, external_ref)
);
alter table post_media enable row level security;
create policy tenant on post_media to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on post_media to realtoros_app;

create table ig_profiles (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  handle text not null,
  display_name text,
  avatar_url text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, handle)
);
alter table ig_profiles enable row level security;
create policy tenant on ig_profiles to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
grant select, insert, update, delete on ig_profiles to realtoros_app;
