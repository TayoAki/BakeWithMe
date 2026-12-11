-- Keyword flows: someone comments or messages a keyword and gets the owner's own words back. Under a post, the
-- answer goes as one private message (where a link can be tapped) with a short public note; when a private message
-- cannot be sent, a public reply is used instead. A workspace can have as many flows as it likes.
alter table auto_templates drop constraint auto_templates_kind_check;
alter table auto_templates add constraint auto_templates_kind_check check (kind in ('guide', 'quiz', 'hours', 'thanks', 'flow'));
alter table auto_templates drop constraint auto_templates_workspace_id_kind_key;
create unique index auto_templates_one_per_kind on auto_templates (workspace_id, kind) where kind <> 'flow';
alter table auto_templates add column dm_text text, add column public_only text;
