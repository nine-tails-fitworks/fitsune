-- Free questions per character and month (UTC). No reference to the character: whoever deletes the account and comes
-- back has not got new ones. The cleanup deletes the row when the month is over.
create table ai_used (
  character_id bigint not null,
  month date not null,
  used int not null check (used >= 0),
  primary key (character_id, month)
);

alter table ai_question
  -- Who has asked, for giving a free question back.
  add column character_id bigint references character on delete set null,
  -- The trade place whose prices count, such as station:60003760. Null for the standard one.
  add column place text;
create index on ai_question (character_id);
