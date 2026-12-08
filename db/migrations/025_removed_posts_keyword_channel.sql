-- A keyword template can listen in direct messages, in comments, or in both.
alter table auto_templates add column applies_to text not null default 'both' check (applies_to in ('both', 'dm', 'comment'));

-- A published post that is no longer on Instagram. It stays in the record, marked, with the number of
-- checks in a row that could not find it (one miss can be a passing error, so two are needed).
alter table deliveries add column removed_at timestamptz;
alter table deliveries add column missing_checks int not null default 0;
