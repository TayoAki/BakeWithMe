-- The CRM is Instagram-first: a contact is known by their handle, and the default touch is a direct message.
alter table contacts add column ig_handle text;
alter table contacts add column ig_user_id text;
create index contacts_ig on contacts (workspace_id, lower(ig_handle));
alter table touches drop constraint touches_channel_check;
alter table touches add constraint touches_channel_check check (channel in ('dm', 'email', 'call', 'text'));
