-- Instagram can also be connected through Outstand, which carries publishing, analytics, comments and direct messages.
alter table connections drop constraint connections_provider_check;
alter table connections add constraint connections_provider_check check (provider in ('instagram', 'sandbox', 'composio', 'outstand'));
