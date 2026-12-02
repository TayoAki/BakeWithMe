-- Instagram accounts can also be connected through Composio.
alter table connections drop constraint connections_provider_check;
alter table connections add constraint connections_provider_check check (provider in ('instagram', 'sandbox', 'composio'));
