-- When a listing can be shown, and how showings booked from a conversation are tied back to it.
-- showing_rules: { windows: [{ days: [1..7, Monday = 1], start: 'HH:MM', end: 'HH:MM' }], minutes, travel, noticeHours, note }
alter table listings add column showing_rules jsonb;
alter table showings add column inbox_item_id uuid references inbox_items(id) on delete set null,
  add column source text not null default 'manual' check (source in ('manual', 'instagram'));
alter table inbox_items add column offered_slots jsonb, add column showing_id uuid references showings(id) on delete set null;
