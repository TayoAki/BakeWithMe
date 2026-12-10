-- Engage: posts going viral in the brand's niche. Each found post carries how far it runs ahead of the posts
-- beside it; the ones well ahead are listed first with a comment, an idea for the brand's own post and a note
-- asking to share it. What the person did with each (commented, reposted, asked, made their own) is kept.
alter table engage_items drop constraint engage_items_source_check;
alter table engage_items add constraint engage_items_source_check check (source in ('community', 'account', 'topic', 'trend'));
alter table engage_items
  add column plays int,
  add column lift numeric(8,1),
  add column viral boolean not null default false,
  add column take text not null default '',
  add column ask text not null default '',
  add column did text[] not null default '{}';
