-- Engagement numbers on published posts, plus two more formats: a Story with every launch and an uploaded Reel.
alter table post_versions drop constraint post_versions_slot_check;
alter table post_versions add constraint post_versions_slot_check check (slot between 1 and 5);
alter table post_versions drop constraint post_versions_kind_check;
alter table post_versions add constraint post_versions_kind_check check (kind in ('photo', 'carousel', 'story', 'reel'));
alter table assets drop constraint assets_kind_check;
alter table assets add constraint assets_kind_check check (kind in ('photo', 'render', 'video'));

-- The latest numbers Instagram reported for a published post, and when they were read.
alter table deliveries add column stats jsonb;
alter table deliveries add column stats_at timestamptz;
-- Whether the connection can read reach, views and saves (the insights permission). Likes and comments need only basic access.
alter table connections add column can_insights boolean not null default false;
