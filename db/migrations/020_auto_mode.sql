-- Auto mode: the owner's standing approval. When it is on, drafted posts are scheduled and drafted replies are sent
-- without waiting for a person. Whoever turned it on is recorded, because every automatic approval is made in their name.
alter table workflow_policies add column auto boolean not null default false,
  add column auto_by uuid references users(id) on delete set null, add column auto_at timestamptz;
alter table workspaces add column auto_reply text not null default 'off' check (auto_reply in ('off', 'simple', 'all')),
  add column auto_reply_by uuid references users(id) on delete set null;
