-- Capturing details from Instagram: the owner's choices, what a private message adds to a public answer,
-- and whether a reply is the coupon message (sent once per person).
alter table workspaces add column capture jsonb not null default '{}';
alter table inbox_items add column dm_extra text;
alter table inbox_items add column coupon boolean not null default false;
alter table contact_events drop constraint contact_events_kind_check;
alter table contact_events add constraint contact_events_kind_check check (kind in ('created', 'stage', 'merged', 'shared'));
