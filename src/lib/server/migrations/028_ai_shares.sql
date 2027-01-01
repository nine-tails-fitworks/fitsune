-- Who may ask the AI at whose cost. A payer is an account with a key of its own, or null: the operator, whose key and
-- limit are in the settings. Money is in nano-USD.

alter table ai_key
  add provider text not null default 'anthropic' check (provider in ('anthropic', 'openai', 'openrouter', 'eurouter')),
  -- The most that all shares of this key cost together in a month. Null: never set, so nothing can be shared.
  add share_nano bigint check (share_nano > 0);

-- Each provider is asked for on its own. What there is was given for Anthropic.
alter table ai_consent
  add provider text not null default 'anthropic' check (provider in ('anthropic', 'openai', 'openrouter', 'eurouter')),
  drop constraint ai_consent_pkey,
  add primary key (account_id, provider);

create table ai_share (
  id uuid primary key default gen_random_uuid(),
  giver_id uuid references account on delete cascade,
  kind text not null check (kind in ('character', 'corporation', 'alliance')),
  eve_id bigint not null,
  name text not null check (char_length(name) between 1 and 200),
  -- Only for a character: whose it was when it was shared, as EVE says it. Null until Fitsune knows it, and after the end.
  owner_hash text check (owner_hash is null or kind = 'character' and ended_at is null),
  -- The character that has given it, for those who get it. It stays when that character leaves the account, so that no other one of the giver shows. Null for the end.
  giver_name text check (giver_name is null or ended_at is null),
  -- Questions of one person in a month, over all of its characters and all shares of this giver.
  per_month int not null default 10 check (per_month between 1 and 1000),
  created_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index ai_share_one on ai_share (giver_id, kind, eve_id) nulls not distinct where ended_at is null;
create index on ai_share (kind, eve_id) where ended_at is null;

-- Who has granted, changed and ended a share, and why it has ended.
create table ai_share_log (
  id bigint generated always as identity primary key,
  share_id uuid not null references ai_share on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('granted', 'changed', 'ended')),
  -- revoked: by the giver. key: its key is gone. account: the one of the operator is. sold: the character has another owner.
  why text check (why in ('revoked', 'key', 'account', 'sold')),
  -- The number from then on.
  per_month int,
  -- The character of the giver. Null: nobody has done it, or the character is gone.
  actor_id bigint references character on delete set null,
  check ((kind = 'ended') = (why is not null)),
  check ((kind = 'ended') = (per_month is null))
);
create index on ai_share_log (share_id);
create index on ai_share_log (actor_id);

-- Whose the character of OWNER_CHARACTER_ID was when Fitsune first saw it, or was confirmed to be. No reference: it outlives the character.
create table ai_owner (
  character_id bigint primary key,
  owner_hash text not null
);

-- What each payer has paid for others. Questions with the own key are not in it.
alter table ai_question drop constraint ai_question_month_fkey;
alter table ai_month
  drop constraint ai_month_pkey,
  alter month set not null,
  add payer_id uuid references account on delete cascade,
  add constraint ai_month_payer unique nulls not distinct (payer_id, month);

-- What has been asked at the cost of others, for the character that the share reaches. What there is was paid by the operator.
alter table ai_used
  drop constraint ai_used_pkey,
  alter character_id set not null,
  alter month set not null,
  add payer_id uuid references account on delete cascade,
  -- Whose the character was, as EVE says it: whoever buys it neither sees nor uses up what the seller has asked. Empty: not known any more.
  add owner_hash text,
  add spent bigint not null default 0 check (spent >= 0),
  add constraint ai_used_payer unique nulls not distinct (character_id, owner_hash, month, payer_id);
update ai_used set owner_hash = coalesce((select owner_hash from character where id = character_id), '');
alter table ai_used alter owner_hash set not null;
create index on ai_used (payer_id);

-- No references: a question outlives the account and the share that pay for it.
alter table ai_question
  -- Neither this one: what a character has cost is still counted when it is unlinked meanwhile.
  drop constraint ai_question_character_id_fkey,
  add payer_id uuid,
  add share_id uuid,
  -- Of character_id, to find its row of ai_used.
  add owner_hash text;
update ai_question set payer_id = account_id where own;
update ai_question set owner_hash = coalesce((select owner_hash from character where id = character_id), '');
alter table ai_question
  add check (own = (payer_id is not distinct from account_id)),
  add check (not own or share_id is null);

-- What an account has been told of the shares it gets: for each giver the one that counts. What differs from it at a visit
-- becomes a notice, so granting to a corporation writes nothing for its members.
create table ai_reached (
  account_id uuid not null references account on delete cascade,
  -- Null: the operator. No reference: when the giver is gone meanwhile, the next visit says so.
  giver_id uuid,
  share_id uuid not null,
  -- As it was told, because the share forgets it at its end.
  giver_name text not null,
  kind text not null check (kind in ('character', 'corporation', 'alliance')),
  name text not null,
  per_month int not null,
  constraint ai_reached_giver unique nulls not distinct (account_id, giver_id)
);
create index on ai_reached (share_id);

create table ai_notice (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  at timestamptz not null default now(),
  read_at timestamptz,
  -- For whom a share is: granted, changed, ended. For its giver: used80, used100 (not enough left for a question), refused (the key, by the provider).
  kind text not null check (kind in ('granted', 'changed', 'ended', 'used80', 'used100', 'refused')),
  -- gone: the key or the account of the giver, and not which. left: the share goes on, but reaches no character of the account.
  why text check (why in ('revoked', 'gone', 'sold', 'left')),
  -- It is about the key of the operator.
  operator boolean not null,
  giver_name text,
  share_kind text check (share_kind in ('character', 'corporation', 'alliance')),
  name text,
  per_month int,
  -- Of the money that is used up.
  month date,
  -- Which key was refused: when it was stored, or for the one of the operator its SHA-256. Never shown.
  key_mark text,
  check ((kind = 'ended') = (why is not null)),
  check ((kind in ('granted', 'changed', 'ended')) = (giver_name is not null and share_kind is not null and name is not null)),
  check ((kind in ('granted', 'changed')) = (per_month is not null)),
  check ((kind in ('used80', 'used100')) = (month is not null)),
  check ((kind = 'refused') = (key_mark is not null))
);
create index on ai_notice (account_id);
-- Each once, whoever notices it first.
create unique index ai_notice_once on ai_notice (account_id, operator, kind, month, key_mark) nulls not distinct where kind in ('used80', 'used100', 'refused');
