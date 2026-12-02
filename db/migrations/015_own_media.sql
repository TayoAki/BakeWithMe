-- An agent's own photos or video for a listing become posts of their own, beside the drafted ones (slots 6 to 9).
alter table post_versions drop constraint post_versions_slot_check;
alter table post_versions add constraint post_versions_slot_check check (slot between 1 and 9);
