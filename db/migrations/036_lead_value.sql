-- A comment or message that shows buying interest becomes a lead by itself, carrying what the sale could be worth:
-- the price of the product the post is about, or, when the post is tied to no product, the average price of the
-- kind of piece the person named ("this shirt").
alter table leads add column value numeric(12,2), add column value_basis text, add column auto boolean not null default false;
