-- A customer's record: what happened to it, notes about the person, and things to do for them.

-- Changes to the record itself (made, stage changed, another record merged in). Messages, replies and
-- follow-ups already live in their own tables and join the timeline when it is read.
create table contact_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  kind text not null check (kind in ('created', 'stage', 'merged')),
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index contact_events_contact on contact_events (contact_id, at desc);

create table contact_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  body text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index contact_notes_contact on contact_notes (contact_id, created_at desc);

create table contact_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  title text not null,
  due_on date,
  done_at timestamptz,
  done_by uuid references users(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index contact_tasks_open on contact_tasks (workspace_id, due_on) where done_at is null;

do $$
declare t text;
begin
  foreach t in array array['contact_events', 'contact_notes', 'contact_tasks'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to realtoros_app using (workspace_id = nullif(current_setting(''app.workspace_id'', true), '''')::uuid) with check (workspace_id = nullif(current_setting(''app.workspace_id'', true), '''')::uuid)', t);
    execute format('grant select, insert, update, delete on %I to realtoros_app', t);
  end loop;
end $$;

-- Every way a record is made or moved between stages is written down, whichever part of the app did it.
create function contact_event_log() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into contact_events(workspace_id, contact_id, kind, detail) values (new.workspace_id, new.id, 'created', jsonb_build_object('stage', new.stage));
  elsif new.stage is distinct from old.stage then
    insert into contact_events(workspace_id, contact_id, kind, detail) values (new.workspace_id, new.id, 'stage', jsonb_build_object('from', old.stage, 'to', new.stage));
  end if;
  return null;
end $$;
create trigger contact_event_log after insert or update of stage on contacts for each row execute function contact_event_log();
