-- How a brand sounds and what it promises: answers from the brand setup, used in every drafted reply and caption.
alter table workspaces add column brand_profile jsonb not null default '{}';
