-- Whole conversations, both directions, with their media. Each message Instagram holds for a conversation is
-- kept once, by its own id, so a reply sent from the Instagram app shows beside the ones sent from here, and a
-- photo, a shared post or a story reply shows as what it is.
alter table thread_messages
  add column conversation_id text,
  add column external_id text,
  add column direction text not null default 'out' check (direction in ('in', 'out')),
  add column attachments jsonb not null default '[]',
  add column kind text not null default 'text' check (kind in ('text', 'story_reply', 'story_mention', 'media')),
  add column sent_at timestamptz;
update thread_messages set sent_at = created_at where sent_at is null;
create unique index thread_messages_external on thread_messages (workspace_id, external_id) where external_id is not null;
alter table connections add column conversations_synced_at timestamptz;
