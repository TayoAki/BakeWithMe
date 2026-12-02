-- Answering a comment in a direct message. Instagram allows one private reply per comment, to the commenter's id.
alter table inbox_items add column author_ref text;
alter table inbox_items add column reply_via text check (reply_via in ('public', 'dm'));
