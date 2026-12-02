-- Files can be attached to a guide page.
alter table documents drop constraint documents_subject_type_check;
alter table documents add constraint documents_subject_type_check check (subject_type in ('transaction', 'pack', 'guide'));
