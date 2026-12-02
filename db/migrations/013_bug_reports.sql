-- Problems reported by people using the app, with where they were when it happened.
create table bug_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  message text not null check (char_length(message) between 5 and 4000),
  page text,
  context jsonb not null default '{}',
  screenshot_key text,
  status text not null default 'new' check (status in ('new', 'seen', 'fixed', 'closed')),
  operator_note text,
  created_at timestamptz not null default now()
);
create index bug_reports_open on bug_reports(created_at desc) where status in ('new', 'seen');
alter table bug_reports enable row level security;
create policy tenant on bug_reports to realtoros_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
-- People file reports and see their own workspace's; only an operator changes a report's status.
grant select, insert on bug_reports to realtoros_app;
