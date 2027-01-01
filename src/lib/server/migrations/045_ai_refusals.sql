-- From whom an account takes no questions. It holds for all shares of this giver, also for later ones.
create table ai_refusal (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  -- Null: the operator.
  giver_id uuid references account on delete cascade,
  -- As it was told. The account behind it is never named.
  giver_name text not null check (char_length(giver_name) <= 200),
  at timestamptz not null default now(),
  constraint ai_refusal_giver unique nulls not distinct (account_id, giver_id)
);
create index on ai_refusal (giver_id);

-- empty: the account at the provider has no credit left. Once in a month for each key, which stands in key_mark.
alter table ai_notice
  drop constraint ai_notice_kind_check,
  drop constraint ai_notice_check4,
  add constraint ai_notice_kind_check check (kind in ('granted', 'changed', 'ended', 'used80', 'used100', 'refused', 'empty')),
  add constraint ai_notice_mark_check check ((kind in ('refused', 'empty')) = (key_mark is not null));
drop index ai_notice_once;
create unique index ai_notice_once on ai_notice (account_id, operator, kind, month, key_mark) nulls not distinct where kind in ('used80', 'used100', 'refused', 'empty');
