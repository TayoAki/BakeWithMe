-- What each message is (tags and mood), two more ways to answer it, and whether its comment is hidden on Instagram.
alter table inbox_items add column tags text[] not null default '{}';
alter table inbox_items add column sentiment text check (sentiment in ('positive', 'neutral', 'negative'));
alter table inbox_items add column alt_replies jsonb not null default '[]';
alter table inbox_items add column hidden_at timestamptz;
alter table inbox_items add column hidden_auto boolean not null default false;
create index inbox_items_tags on inbox_items using gin (tags);

-- The owner's standing choice to hide spam comments on Instagram without being asked each time.
alter table workspaces add column auto_hide_spam boolean not null default false;

alter table sandbox_inbox add column hidden boolean not null default false;
