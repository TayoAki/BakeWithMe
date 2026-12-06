-- A second product runs on this codebase: a store's customers are people who follow, ask and buy, not buyer and
-- seller leads. The stages a person can be in now cover both products; each product offers only its own.
alter table contacts drop constraint contacts_stage_check;
alter table contacts add constraint contacts_stage_check check (stage in ('buyer_lead', 'seller_lead', 'past_client', 'other', 'follower', 'shopper', 'customer', 'vip'));
