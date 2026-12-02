-- Plans set how many quizzes a workspace may have; a quiz link can also be sent by an auto-send template.
alter table workspaces add column plan text not null default 'starter' check (plan in ('starter', 'growth', 'pro'));
alter table auto_templates drop constraint auto_templates_kind_check;
alter table auto_templates add constraint auto_templates_kind_check check (kind in ('guide', 'quiz', 'hours', 'thanks'));
